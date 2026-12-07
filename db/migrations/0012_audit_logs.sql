-- Módulo de Auditoria & Logs (transversal) — trilha de auditoria imutável com
-- hash-chain anti-adulteração, logs estruturados da aplicação e configurações
-- de retenção/nível por empresa. Acesso exclusivo ao papel `admin` é imposto
-- no backend (src/lib/audit/* + /api/admin/audit/* + tela /admin/audit).
-- Idempotente: pode rodar quantas vezes for preciso.
--
-- Convencoes:
--  * audit_events e append-only no servico (store.ts nunca faz UPDATE/DELETE,
--    exceto o expurgo por retencao). `hash` = sha256(prev_hash || payload
--    canonico); o servico de verificacao recalcula a cadeia.
--  * company_id NULL = evento de plataforma (sem empresa) ou empresa removida
--    (ON DELETE SET NULL preserva o historico de auditoria).
--  * Segredos sao redigidos ANTES de gravar (lib/audit/domain.redactValue).

CREATE TABLE IF NOT EXISTS crm_multi.audit_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid REFERENCES crm_multi.companies(id) ON DELETE SET NULL,
  actor_type  text NOT NULL DEFAULT 'system'
              CHECK (actor_type IN ('user', 'api_key', 'system', 'webhook', 'anonymous')),
  actor_id    text,
  actor_label text,
  actor_role  text,
  action      text NOT NULL,
  category    text NOT NULL DEFAULT 'general',
  entity_type text NOT NULL DEFAULT '',
  entity_id   text NOT NULL DEFAULT '',
  summary     text NOT NULL DEFAULT '',
  before      jsonb,
  after       jsonb,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  source      text NOT NULL DEFAULT 'system'
              CHECK (source IN ('ui', 'api', 'webhook', 'cron', 'system', 'script')),
  ip          text,
  user_agent  text,
  request_id  text,
  prev_hash   text,
  hash        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_events_hash
  ON crm_multi.audit_events (hash);
CREATE INDEX IF NOT EXISTS idx_audit_events_created
  ON crm_multi.audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_company_created
  ON crm_multi.audit_events (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created
  ON crm_multi.audit_events (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_action_created
  ON crm_multi.audit_events (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_category_created
  ON crm_multi.audit_events (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_entity
  ON crm_multi.audit_events (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_request
  ON crm_multi.audit_events (request_id);

CREATE TABLE IF NOT EXISTS crm_multi.app_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level       text NOT NULL DEFAULT 'info'
              CHECK (level IN ('debug', 'info', 'warn', 'error', 'fatal')),
  module      text NOT NULL DEFAULT 'app',
  message     text NOT NULL,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  error       text,
  stack       text,
  company_id  uuid REFERENCES crm_multi.companies(id) ON DELETE SET NULL,
  user_id     text,
  request_id  text,
  env         text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_logs_created
  ON crm_multi.app_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_logs_level_created
  ON crm_multi.app_logs (level, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_logs_module_created
  ON crm_multi.app_logs (module, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_logs_request
  ON crm_multi.app_logs (request_id);
CREATE INDEX IF NOT EXISTS idx_app_logs_company_created
  ON crm_multi.app_logs (company_id, created_at DESC);

-- Configuracao por empresa (company_id NULL = padrao da plataforma).
CREATE TABLE IF NOT EXISTS crm_multi.audit_settings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            uuid REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  enabled               boolean NOT NULL DEFAULT true,
  min_level             text NOT NULL DEFAULT 'info'
                        CHECK (min_level IN ('debug', 'info', 'warn', 'error', 'fatal')),
  retention_days_audit  integer NOT NULL DEFAULT 365 CHECK (retention_days_audit >= 1),
  retention_days_logs   integer NOT NULL DEFAULT 90 CHECK (retention_days_logs >= 1),
  updated_by            uuid REFERENCES crm_multi.users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_settings_scope
  ON crm_multi.audit_settings (coalesce(company_id::text, '__platform__'));

-- Linha padrao da plataforma ( company_id NULL ) — idempotente.
INSERT INTO crm_multi.audit_settings (company_id, enabled, min_level, retention_days_audit, retention_days_logs)
VALUES (NULL, true, 'info', 365, 90)
ON CONFLICT (coalesce(company_id::text, '__platform__')) DO NOTHING;
