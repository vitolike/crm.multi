-- ============================================================================
-- Pool de envio de e-mail (migration 0016)
--
-- Várias contas do MESMO serviço (ex.: vários SMTPs, vários Resend) podem
-- enviar SIMULTANEAMENTE pelas campanhas, cada uma com:
--   - sending_enabled : entra ou não na rotação do pool;
--   - send_quota      : quantidade que a conta aceita no período
--                       (send_quota_period = day | month | total;
--                        NULL = sem cota);
--   - hourly_limit    : teto de e-mails na última hora (janela móvel de
--                       60 minutos; NULL = sem limite por hora).
--
-- A tabela é separada de provider_connections de propósito: aquela guarda
-- UMA conexão por provedor/empresa (catálogo de integrações, IA, social,
-- SMS etc. dependem disso) e não deve ser afrouxada. O pool é a camada de
-- envio de e-mail das campanhas; sem nenhuma conta aqui, o comportamento
-- legado (conexão do catálogo > .env > simulado) continua valendo.
--
-- email_send_events é o livro de uso: cada envio reserva uma linha
-- ('reserved') antes de chamar o provedor e a fecha como 'sent'/'failed'.
-- A contagem de cota/limite-hora soma 'sent' + 'reserved' recentes, o que
-- segura o teto mesmo com lotes concorrentes (reserva sob advisory lock).
-- Reserva órfã (processo morreu no meio) expira da contagem em 10 minutos.
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

CREATE TABLE IF NOT EXISTS crm_multi.email_sender_accounts (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id        uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    -- resend | amazon-ses | smtp (provedores de e-mail do registry)
    provider_id       text NOT NULL CHECK (provider_id IN ('resend', 'amazon-ses', 'smtp')),
    -- nome dado pelo usuário: "SMTP principal", "Resend backup", ...
    label             text NOT NULL,
    status            text NOT NULL DEFAULT 'configuring'
                        CHECK (status IN ('connected', 'error', 'configuring')),
    -- segredos criptografados (AES-256-GCM) no app, como provider_connections
    config            jsonb NOT NULL DEFAULT '{}'::jsonb,
    sending_enabled   boolean NOT NULL DEFAULT true,
    send_quota        integer CHECK (send_quota IS NULL OR send_quota > 0),
    send_quota_period text NOT NULL DEFAULT 'day'
                        CHECK (send_quota_period IN ('day', 'month', 'total')),
    hourly_limit      integer CHECK (hourly_limit IS NULL OR hourly_limit > 0),
    -- desempate manual na distribuição (menor = preferida)
    priority          integer NOT NULL DEFAULT 100,
    last_error        text,
    last_validated_at timestamptz,
    created_by        text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.email_sender_accounts IS 'Contas de envio de e-mail do pool (várias por serviço/empresa), com cota e limite por hora.';
COMMENT ON COLUMN crm_multi.email_sender_accounts.send_quota IS 'Quantidade aceita no período (send_quota_period); NULL = ilimitado.';
COMMENT ON COLUMN crm_multi.email_sender_accounts.hourly_limit IS 'Teto na janela móvel de 60 minutos; NULL = ilimitado.';

CREATE INDEX IF NOT EXISTS idx_email_sender_accounts_company
    ON crm_multi.email_sender_accounts(company_id, sending_enabled, status);
-- Mesmo rótulo duas vezes na mesma empresa confunde a operação: bloqueia.
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_sender_accounts_company_label
    ON crm_multi.email_sender_accounts(company_id, lower(label));

CREATE TABLE IF NOT EXISTS crm_multi.email_send_events (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    sender_account_id   uuid NOT NULL REFERENCES crm_multi.email_sender_accounts(id) ON DELETE CASCADE,
    provider_id         text NOT NULL,
    -- entrega de campanha que originou o envio (NULL = e-mail de teste)
    campaign_delivery_id uuid REFERENCES crm_multi.campaign_deliveries(id) ON DELETE SET NULL,
    kind                text NOT NULL DEFAULT 'campaign' CHECK (kind IN ('campaign', 'test')),
    status              text NOT NULL DEFAULT 'reserved'
                          CHECK (status IN ('reserved', 'sent', 'failed')),
    error               text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    completed_at        timestamptz
);
COMMENT ON TABLE crm_multi.email_send_events IS 'Livro de uso do pool de e-mail: reserva antes do envio, fecha sent/failed. Base da cota e do limite por hora.';

CREATE INDEX IF NOT EXISTS idx_email_send_events_account_created
    ON crm_multi.email_send_events(sender_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_send_events_company_created
    ON crm_multi.email_send_events(company_id, created_at DESC);

-- Qual conta do pool enviou cada entrega (snapshot do rótulo sobrevive à
-- exclusão da conta).
ALTER TABLE crm_multi.campaign_deliveries
    ADD COLUMN IF NOT EXISTS sender_account_id uuid
        REFERENCES crm_multi.email_sender_accounts(id) ON DELETE SET NULL;
ALTER TABLE crm_multi.campaign_deliveries
    ADD COLUMN IF NOT EXISTS sender_label text;
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_sender_account
    ON crm_multi.campaign_deliveries(sender_account_id, sent_at DESC)
    WHERE sender_account_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_email_sender_accounts_updated_at ON crm_multi.email_sender_accounts;
CREATE TRIGGER trg_email_sender_accounts_updated_at BEFORE UPDATE ON crm_multi.email_sender_accounts
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();
