-- ============================================================================
-- Perfis de usuario (login do painel web). A API /api/v1 continua so por API Key.
-- role: admin (tudo) | operator (leads/pipeline) | viewer (somente leitura)
-- company_id NULL = acesso a todas as empresas; preenchido = restrito a empresa.
-- Senhas: hash scrypt (node:crypto) em password_hash — nunca texto plano.
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

CREATE TABLE IF NOT EXISTS crm_multi.users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    email         text NOT NULL,
    password_hash text NOT NULL,
    role          text NOT NULL DEFAULT 'operator' CHECK (role IN ('admin','operator','viewer')),
    company_id    uuid REFERENCES crm_multi.companies(id) ON DELETE SET NULL,
    is_active     boolean NOT NULL DEFAULT true,
    last_login_at timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
    ON crm_multi.users(lower(email));

CREATE INDEX IF NOT EXISTS idx_users_company_id ON crm_multi.users(company_id);

DROP TRIGGER IF EXISTS trg_users_updated_at ON crm_multi.users;
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON crm_multi.users
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();
