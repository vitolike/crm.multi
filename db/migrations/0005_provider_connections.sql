-- Conexões de provedores de integração por empresa (tenant).
-- O catálogo de provedores vive no código (src/lib/integrations/registry.ts);
-- aqui ficam apenas as conexões concretas: status, config (segredos
-- criptografados com AES-256-GCM no app) e última validação.
CREATE TABLE IF NOT EXISTS crm_multi.provider_connections (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  provider_id       text NOT NULL,
  status            text NOT NULL DEFAULT 'configuring'
                    CHECK (status IN ('not_connected', 'connected', 'error', 'configuring')),
  config            jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error        text,
  last_validated_at timestamptz,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, provider_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_connections_company_id
  ON crm_multi.provider_connections (company_id);
