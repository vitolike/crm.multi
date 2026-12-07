-- ============================================================================
-- Schema: crm_multi  (CRM Multi-Nicho e Multi-Empresa — foco inicial iGaming)
-- Banco: PostgreSQL existente (database "api"). Schema NOVO e isolado:
-- nao toca em nenhuma tabela de outros sistemas (ex.: crm_igaming, public).
-- Idempotente: pode ser executado varias vezes (IF NOT EXISTS / ON CONFLICT).
-- Aplicar com: npm run db:migrate
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS crm_multi;

COMMENT ON SCHEMA crm_multi IS 'CRM multi-nicho/multi-empresa (foco inicial iGaming). Nichos, empresas, leads, timeline e chaves de integracao.';

SET search_path = crm_multi, public;

-- ----------------------------------------------------------------------------
-- Trigger generica de updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_multi.set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- Nichos: iGaming, Apostas Esportivas, Financas, Saude...
-- stages:        [{"key":"novo","label":"Novo","color":"#2563eb"}, ...]
-- custom_fields: [{"key":"player_id","label":"Player ID","type":"text"}, ...]
--                type: text | number | boolean | date | select (options:[...])
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.niches (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug          text NOT NULL UNIQUE,
    name          text NOT NULL,
    description   text,
    color         text NOT NULL DEFAULT '#2563eb',
    stages        jsonb NOT NULL DEFAULT '[
                    {"key":"novo","label":"Novo","color":"#2563eb"},
                    {"key":"contato","label":"Em contato","color":"#d97706"},
                    {"key":"qualificado","label":"Qualificado","color":"#059669"},
                    {"key":"proposta","label":"Proposta","color":"#7c3aed"},
                    {"key":"ganho","label":"Ganho","color":"#16a34a"},
                    {"key":"perdido","label":"Perdido","color":"#dc2626"}
                  ]'::jsonb,
    custom_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.niches IS 'Nichos de negocio com funil (stages) e campos customizaveis (custom_fields) proprios.';

-- ----------------------------------------------------------------------------
-- Empresas (tenants comerciais). Uma empresa pode operar em varios nichos.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.companies (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug       text NOT NULL UNIQUE,
    name       text NOT NULL,
    legal_name text,
    domain     text,
    status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
    settings   jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.companies IS 'Empresas/operacoes vinculadas a um ou mais nichos.';

CREATE TABLE IF NOT EXISTS crm_multi.company_niches (
    company_id uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    niche_id   uuid NOT NULL REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (company_id, niche_id)
);
CREATE INDEX IF NOT EXISTS idx_company_niches_niche_id ON crm_multi.company_niches(niche_id);

-- ----------------------------------------------------------------------------
-- Leads: nucleo do CRM.
-- Deduplicacao dentro da empresa via indices unicos parciais (cpf/email/documento).
-- metadata: dados especificos do nicho (iGaming: player_id, afiliado,
--           primeiro_deposito, vip_tier, utm_*; financas: renda, etc.)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.leads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    niche_id        uuid NOT NULL REFERENCES crm_multi.niches(id) ON DELETE CASCADE,
    name            text NOT NULL,
    document        text,
    cpf             text,
    email           text,
    phone           text,
    status          text NOT NULL DEFAULT 'novo',
    source          text NOT NULL DEFAULT 'manual',
    score           integer NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
    assigned_to     text,
    notes           text,
    metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
    last_activity_at timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.leads IS 'Leads por empresa+nicho. Upsert da integracao deduplica por cpf/email/documento dentro da empresa.';

CREATE INDEX IF NOT EXISTS idx_leads_company_id ON crm_multi.leads(company_id);
CREATE INDEX IF NOT EXISTS idx_leads_niche_id   ON crm_multi.leads(niche_id);
CREATE INDEX IF NOT EXISTS idx_leads_status     ON crm_multi.leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON crm_multi.leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_company_status ON crm_multi.leads(company_id, status);
CREATE INDEX IF NOT EXISTS idx_leads_metadata_gin ON crm_multi.leads USING gin(metadata);

-- Unicidade parcial p/ deduplicacao (ignora NULLs/vazios tratados na aplicacao)
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_company_cpf
    ON crm_multi.leads(company_id, cpf) WHERE cpf IS NOT NULL AND cpf <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_company_email
    ON crm_multi.leads(company_id, lower(email)) WHERE email IS NOT NULL AND email <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_company_document
    ON crm_multi.leads(company_id, document) WHERE document IS NOT NULL AND document <> '';

-- ----------------------------------------------------------------------------
-- Timeline/historico do lead
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.lead_activities (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id     uuid NOT NULL REFERENCES crm_multi.leads(id) ON DELETE CASCADE,
    type        text NOT NULL DEFAULT 'created',
    title       text NOT NULL,
    description text,
    actor       text NOT NULL DEFAULT 'system',
    payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_activities_lead_created
    ON crm_multi.lead_activities(lead_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- Chaves de API da integracao externa (hash SHA-256; nunca o segredo em claro)
-- company_id NULL = chave global (acessa qualquer empresa).
-- Alem destas, a aplicacao aceita CRM_API_KEYS no ambiente (chaves globais).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.api_keys (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    name         text NOT NULL,
    key_prefix   text NOT NULL,
    key_hash     text NOT NULL UNIQUE,
    is_active    boolean NOT NULL DEFAULT true,
    last_used_at timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON crm_multi.api_keys(key_hash) WHERE is_active;

-- ----------------------------------------------------------------------------
-- Triggers updated_at
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_niches_updated_at ON crm_multi.niches;
CREATE TRIGGER trg_niches_updated_at BEFORE UPDATE ON crm_multi.niches
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

DROP TRIGGER IF EXISTS trg_companies_updated_at ON crm_multi.companies;
CREATE TRIGGER trg_companies_updated_at BEFORE UPDATE ON crm_multi.companies
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

DROP TRIGGER IF EXISTS trg_leads_updated_at ON crm_multi.leads;
CREATE TRIGGER trg_leads_updated_at BEFORE UPDATE ON crm_multi.leads
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

DROP TRIGGER IF EXISTS trg_api_keys_updated_at ON crm_multi.api_keys;
CREATE TRIGGER trg_api_keys_updated_at BEFORE UPDATE ON crm_multi.api_keys
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();
