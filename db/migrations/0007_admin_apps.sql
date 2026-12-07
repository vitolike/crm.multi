-- Módulo de Edição de Aplicações (Admin) — cadastro editável de aplicações,
-- snapshots de versão e auditoria campo a campo. Acesso exclusivo ao papel
-- `admin` é imposto no backend (src/lib/admin-apps.ts + /api/admin/apps/*).
-- Idempotente: pode rodar quantas vezes for preciso.

CREATE TABLE IF NOT EXISTS crm_multi.applications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  description text,
  version     text NOT NULL,
  status      text NOT NULL DEFAULT 'draft'
              CHECK (status IN ('active', 'inactive', 'draft')),
  icon_url    text,
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by  uuid REFERENCES crm_multi.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Nome único ignorando maiúsculas/minúsculas.
CREATE UNIQUE INDEX IF NOT EXISTS uq_applications_name_lower
  ON crm_multi.applications (lower(name));
CREATE INDEX IF NOT EXISTS idx_applications_status
  ON crm_multi.applications (status);
CREATE INDEX IF NOT EXISTS idx_applications_updated_at
  ON crm_multi.applications (updated_at);

-- Versionamento semântico (x.y.z, com pré-release/build opcionais).
ALTER TABLE crm_multi.applications DROP CONSTRAINT IF EXISTS applications_version_semver;
ALTER TABLE crm_multi.applications ADD CONSTRAINT applications_version_semver CHECK (
  version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
);

CREATE TABLE IF NOT EXISTS crm_multi.app_versions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id            uuid NOT NULL REFERENCES crm_multi.applications(id) ON DELETE CASCADE,
  version_number    integer NOT NULL,
  semver            text NOT NULL,
  snapshot          jsonb NOT NULL,
  change_summary    text NOT NULL DEFAULT '',
  source_version_id uuid REFERENCES crm_multi.app_versions(id) ON DELETE SET NULL,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_app_versions_app_number
  ON crm_multi.app_versions (app_id, version_number);
CREATE INDEX IF NOT EXISTS idx_app_versions_app_created
  ON crm_multi.app_versions (app_id, created_at);

CREATE TABLE IF NOT EXISTS crm_multi.app_audit_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id     uuid NOT NULL REFERENCES crm_multi.applications(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES crm_multi.users(id) ON DELETE SET NULL,
  action     text NOT NULL CHECK (action IN ('created', 'updated', 'status_changed', 'rollback')),
  field      text,
  old_value  jsonb,
  new_value  jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_audit_log_app_created
  ON crm_multi.app_audit_log (app_id, created_at);
CREATE INDEX IF NOT EXISTS idx_app_audit_log_user_id
  ON crm_multi.app_audit_log (user_id);

-- ---------------------------------------------------------------------------
-- Seed: aplicações já existentes no workspace (o módulo não cria aplicações
-- pela UI nesta fase — o cadastro inicial entra por migration/processo).
-- ---------------------------------------------------------------------------
INSERT INTO crm_multi.applications (name, description, version, status, icon_url, settings, metadata)
VALUES
  ('CRM Multi', 'Painel CRM multi-nicho e multi-empresa (leads, campanhas e integrações).',
   '1.0.0', 'active', NULL,
   '{"entrypoint": "/dashboard", "runtime": "nextjs"}'::jsonb,
   '{"repository": "crm-multi"}'::jsonb),
  ('iGaming App (Twenty)', 'App Twenty do ecossistema iGaming (jogadores, bônus, pagamentos e riscos).',
   '0.1.0', 'active', NULL,
   '{"runtime": "twenty-app"}'::jsonb,
   '{"repository": "igaming-app"}'::jsonb),
  ('Integration Service', 'Serviço de integração (webhooks HMAC com idempotência) entre PAM e CRM.',
   '0.1.0', 'draft', NULL,
   '{"runtime": "node"}'::jsonb,
   '{"repository": "integration-service"}'::jsonb)
ON CONFLICT (lower(name)) DO NOTHING;

-- Snapshot inicial (versão 1) para cada aplicação semeada ainda sem versões.
INSERT INTO crm_multi.app_versions (app_id, version_number, semver, snapshot, change_summary, created_by)
SELECT
  a.id,
  1,
  a.version,
  jsonb_build_object(
    'name', a.name,
    'description', a.description,
    'version', a.version,
    'status', a.status,
    'iconUrl', a.icon_url,
    'settings', a.settings,
    'metadata', a.metadata
  ),
  'Versão inicial (seed)',
  'system'
FROM crm_multi.applications a
WHERE NOT EXISTS (
  SELECT 1 FROM crm_multi.app_versions v WHERE v.app_id = a.id AND v.version_number = 1
);

-- Auditoria do cadastro inicial (apenas para apps ainda sem nenhum registro).
INSERT INTO crm_multi.app_audit_log (app_id, user_id, action, field, old_value, new_value)
SELECT
  a.id,
  NULL,
  'created',
  NULL,
  NULL,
  jsonb_build_object(
    'name', a.name,
    'description', a.description,
    'version', a.version,
    'status', a.status,
    'iconUrl', a.icon_url,
    'settings', a.settings,
    'metadata', a.metadata
  )
FROM crm_multi.applications a
WHERE NOT EXISTS (
  SELECT 1 FROM crm_multi.app_audit_log l WHERE l.app_id = a.id
);
