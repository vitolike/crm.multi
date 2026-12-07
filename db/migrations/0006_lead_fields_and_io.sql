-- ============================================================================
-- 0006: Campos dinamicos de lead (lead_fields), importacao/exportacao (jobs),
-- webhooks de integracao e indices de listagem.
-- Idempotente (IF NOT EXISTS / NOT EXISTS). Aplicar com: npm run db:migrate
--
-- Decisoes:
--  * O schema de campos vive em lead_fields (escopo: nicho obrigatorio +
--    empresa opcional; company_id NULL = vale para todas as empresas do nicho).
--  * Os VALORES continuam em leads.metadata (JSONB, indice GIN da 0001) e a
--    API expoe esse mesmo JSON como `custom_fields` (sem tags/follow_up_at),
--    sem coluna duplicada nem rewrite da tabela.
--  * Backfill a partir de niches.custom_fields (legado) na ordem original.
-- ============================================================================

SET search_path = crm_multi, public;

-- ----------------------------------------------------------------------------
-- lead_fields: definicao dos campos customizaveis do lead
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_fields (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    niche_id         uuid NOT NULL REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    company_id       uuid REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    key              text NOT NULL,
    label            text NOT NULL,
    type             text NOT NULL DEFAULT 'text'
                       CHECK (type IN ('text','email','phone','number','date','select','multiselect','checkbox','textarea','url')),
    required         boolean NOT NULL DEFAULT false,
    "unique"         boolean NOT NULL DEFAULT false,
    default_value    text,
    options          jsonb NOT NULL DEFAULT '[]'::jsonb,
    validation_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
    "order"          integer NOT NULL DEFAULT 0,
    is_active        boolean NOT NULL DEFAULT true,
    is_system        boolean NOT NULL DEFAULT false,
    show_in_list     boolean NOT NULL DEFAULT false,
    filterable       boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_fields_niche_order
    ON crm_multi.lead_fields(niche_id, "order", created_at);
CREATE INDEX IF NOT EXISTS idx_lead_fields_company
    ON crm_multi.lead_fields(company_id) WHERE company_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lead_fields_scope_key
    ON crm_multi.lead_fields(niche_id, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

COMMENT ON TABLE crm_multi.lead_fields IS 'Schema dinamico de campos do lead por nicho (empresa opcional). Valores ficam em leads.metadata.';
COMMENT ON COLUMN crm_multi.lead_fields.validation_rules IS '{"min":0,"max":10,"min_length":2,"max_length":50,"regex":"...","mask":"..."}';
COMMENT ON COLUMN crm_multi.lead_fields.options IS 'Array JSON de opcoes (strings) para select/multiselect.';

DROP TRIGGER IF EXISTS trg_lead_fields_updated_at ON crm_multi.lead_fields;
CREATE TRIGGER trg_lead_fields_updated_at BEFORE UPDATE ON crm_multi.lead_fields
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

-- Backfill: niches.custom_fields (legado) -> lead_fields (empresa NULL)
INSERT INTO crm_multi.lead_fields
    (niche_id, company_id, key, label, type, required, options, "order")
SELECT
    n.id,
    NULL,
    elem->>'key',
    coalesce(nullif(elem->>'label', ''), elem->>'key'),
    CASE coalesce(elem->>'type', 'text')
      WHEN 'boolean' THEN 'checkbox'
      WHEN 'text' THEN 'text'
      WHEN 'number' THEN 'number'
      WHEN 'date' THEN 'date'
      WHEN 'select' THEN 'select'
      ELSE 'text'
    END,
    coalesce((elem->>'required')::boolean, false),
    CASE WHEN jsonb_typeof(elem->'options') = 'array' THEN elem->'options' ELSE '[]'::jsonb END,
    (ord - 1)::int
FROM crm_multi.niches n
CROSS JOIN LATERAL jsonb_array_elements(coalesce(n.custom_fields, '[]'::jsonb))
    WITH ORDINALITY AS t(elem, ord)
WHERE elem->>'key' IS NOT NULL AND elem->>'key' <> ''
  AND NOT EXISTS (
    SELECT 1 FROM crm_multi.lead_fields lf
    WHERE lf.niche_id = n.id AND lf.company_id IS NULL AND lf.key = elem->>'key'
  );

-- ----------------------------------------------------------------------------
-- lead_field_audit: historico de mudancas de schema
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_field_audit (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_field_id  uuid REFERENCES crm_multi.lead_fields(id) ON DELETE SET NULL,
    niche_id       uuid REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    company_id     uuid REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    action         text NOT NULL CHECK (action IN ('created','updated','deactivated','deleted','reordered','type_changed')),
    actor          text NOT NULL DEFAULT 'system',
    before         jsonb,
    after          jsonb,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_field_audit_field_created
    ON crm_multi.lead_field_audit(lead_field_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- leads: custom_fields NAO e coluna fisica aqui (decisao operacional):
-- os valores vivem em leads.metadata (JSONB, ja indexado por GIN na 0001) e a
-- API expoe esse mesmo JSON como `custom_fields` (sem tags/follow_up_at).
-- Uma coluna GERADA sobre metadata forcaria rewrite de `leads` (base grande,
-- lock exclusivo) — por isso nao entra na migration. Os indices uteis para
-- listagem ja existem na 0001 (company, niche, status, created_at,
-- company+status, GIN(metadata), unicos de cpf/email/documento).
-- Opcional (operacao, fora de transacao, quando houver janela).
-- Na base Startz estes tres foram criados em 2026-12-07 via CREATE INDEX CONCURRENTLY:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_company_created_id
--     ON crm_multi.leads(company_id, created_at DESC, id DESC);
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_company_phone
--     ON crm_multi.leads(company_id, phone) WHERE phone IS NOT NULL AND phone <> '';
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_updated_at
--     ON crm_multi.leads(updated_at DESC);
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- lead_imports: job de importacao (wizard) — linhas ja mapeadas em `rows`,
-- processadas em chunks retomaveis por POST /api/imports/:id/dispatch.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_imports (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    niche_id       uuid NOT NULL REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    actor          text NOT NULL DEFAULT 'ui',
    format         text NOT NULL DEFAULT 'csv',
    filename       text,
    file_hash      text,
    status         text NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued','running','completed','failed')),
    dedup_key      text NOT NULL DEFAULT 'auto',
    dedup_action   text NOT NULL DEFAULT 'update'
                     CHECK (dedup_action IN ('skip','update','create')),
    mapping        jsonb NOT NULL DEFAULT '{}'::jsonb,
    rows           jsonb NOT NULL DEFAULT '[]'::jsonb,
    errors         jsonb NOT NULL DEFAULT '[]'::jsonb,
    total_rows     integer NOT NULL DEFAULT 0,
    processed_rows integer NOT NULL DEFAULT 0,
    created_count  integer NOT NULL DEFAULT 0,
    updated_count  integer NOT NULL DEFAULT 0,
    skipped_count  integer NOT NULL DEFAULT 0,
    error_count    integer NOT NULL DEFAULT 0,
    started_at     timestamptz,
    finished_at    timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_imports_company_created
    ON crm_multi.lead_imports(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_imports_status
    ON crm_multi.lead_imports(status) WHERE status IN ('queued','running');

DROP TRIGGER IF EXISTS trg_lead_imports_updated_at ON crm_multi.lead_imports;
CREATE TRIGGER trg_lead_imports_updated_at BEFORE UPDATE ON crm_multi.lead_imports
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

-- ----------------------------------------------------------------------------
-- lead_exports: auditoria + arquivo assincrono (link valido por 24h)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_exports (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid REFERENCES crm_multi.companies(id) ON DELETE SET NULL,
    niche_id        uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
    actor           text NOT NULL DEFAULT 'ui',
    format          text NOT NULL DEFAULT 'csv',
    filters         jsonb NOT NULL DEFAULT '{}'::jsonb,
    columns         jsonb NOT NULL DEFAULT '[]'::jsonb,
    include_inactive boolean NOT NULL DEFAULT false,
    status          text NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued','ready','failed')),
    row_count       integer,
    filename        text,
    content_type    text,
    content         text,
    expires_at      timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_exports_actor_created
    ON crm_multi.lead_exports(actor, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_exports_expires
    ON crm_multi.lead_exports(expires_at) WHERE status = 'ready';

DROP TRIGGER IF EXISTS trg_lead_exports_updated_at ON crm_multi.lead_exports;
CREATE TRIGGER trg_lead_exports_updated_at BEFORE UPDATE ON crm_multi.lead_exports
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

-- ----------------------------------------------------------------------------
-- Webhooks de entrada (ManyChat/Zapier/Make/Typeform/Google Forms...):
-- mapeamento JSON path -> campo do lead, por provider+empresa+nicho.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_webhook_mappings (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider     text NOT NULL,
    company_id   uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    niche_id     uuid NOT NULL REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    secret_hash  text NOT NULL,
    mapping      jsonb NOT NULL DEFAULT '{}'::jsonb,
    is_active    boolean NOT NULL DEFAULT true,
    created_by   text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, company_id, niche_id)
);
CREATE INDEX IF NOT EXISTS idx_lead_webhook_mappings_provider
    ON crm_multi.lead_webhook_mappings(provider, is_active);

DROP TRIGGER IF EXISTS trg_lead_webhook_mappings_updated_at ON crm_multi.lead_webhook_mappings;
CREATE TRIGGER trg_lead_webhook_mappings_updated_at BEFORE UPDATE ON crm_multi.lead_webhook_mappings
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

CREATE TABLE IF NOT EXISTS crm_multi.lead_webhook_deliveries (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mapping_id uuid REFERENCES crm_multi.lead_webhook_mappings(id) ON DELETE SET NULL,
    provider   text NOT NULL,
    company_id uuid REFERENCES crm_multi.companies(id) ON DELETE SET NULL,
    niche_id   uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
    payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
    status     text NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received','processed','failed')),
    lead_id    uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
    error      text,
    attempts   integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_webhook_deliveries_failed
    ON crm_multi.lead_webhook_deliveries(created_at) WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS idx_lead_webhook_deliveries_provider_created
    ON crm_multi.lead_webhook_deliveries(provider, created_at DESC);

DROP TRIGGER IF EXISTS trg_lead_webhook_deliveries_updated_at ON crm_multi.lead_webhook_deliveries;
CREATE TRIGGER trg_lead_webhook_deliveries_updated_at BEFORE UPDATE ON crm_multi.lead_webhook_deliveries
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();
