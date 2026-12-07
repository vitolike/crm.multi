-- ============================================================================
-- Campanhas multicanal (SMS, WhatsApp, e-mail, Telegram)
-- - campaigns: configuracao da campanha (empresa/nicho, canais, templates por
--   canal, audiencia, agendamento) + ciclo de vida (status).
-- - campaign_deliveries: fila persistida — 1 linha por lead x canal, com o
--   conteudo ja renderizado (snapshot), destinatario, status/provedor/erro.
--   O processamento pode ser retomado em lotes (POST .../send e
--   POST /api/v1/campaigns/dispatch, pensado para cron externo).
-- channels:   ["whatsapp"] | ["email","sms"] | ... (jsonb, subconjunto de
--             whatsapp | email | sms | telegram)
-- templates:  {"whatsapp":{"body":"Ola {{nome}}!"},
--              "email":{"subject":"...","body":"..."}}   (variaveis {{...}})
-- audience:   {"status":"novo","source":null,"q":null,"min_score":0,
--              "lead_ids":null}  (filtros sobre crm_multi.leads)
-- status:     draft | scheduled | sending | paused | completed | failed |
--             cancelled
-- delivery status: pending | sent | simulated | failed | skipped
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

CREATE TABLE IF NOT EXISTS crm_multi.campaigns (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
    niche_id       uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
    name           text NOT NULL,
    description    text,
    channels       jsonb NOT NULL DEFAULT '[]'::jsonb,
    templates      jsonb NOT NULL DEFAULT '{}'::jsonb,
    audience       jsonb NOT NULL DEFAULT '{}'::jsonb,
    status         text NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft','scheduled','sending','paused','completed','failed','cancelled')),
    scheduled_at   timestamptz,
    started_at     timestamptz,
    finished_at    timestamptz,
    enqueued_at    timestamptz,
    audience_count integer NOT NULL DEFAULT 0,
    created_by     text,
    settings       jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.campaigns IS 'Campanhas multicanal (whatsapp/email/sms/telegram) com templates, audiencia e agendamento.';
COMMENT ON COLUMN crm_multi.campaigns.niche_id IS 'NULL = todos os nichos da empresa.';
COMMENT ON COLUMN crm_multi.campaigns.audience_count IS 'Tamanho da audiencia na criacao; atualizado com o snapshot real no enfileiramento.';

CREATE INDEX IF NOT EXISTS idx_campaigns_company_id ON crm_multi.campaigns(company_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_niche_id ON crm_multi.campaigns(niche_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_status ON crm_multi.campaigns(status);
CREATE INDEX IF NOT EXISTS idx_campaigns_created_at ON crm_multi.campaigns(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_scheduled_at ON crm_multi.campaigns(scheduled_at) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS crm_multi.campaign_deliveries (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id          uuid NOT NULL REFERENCES crm_multi.campaigns(id) ON DELETE CASCADE,
    lead_id              uuid NOT NULL REFERENCES crm_multi.leads(id) ON DELETE CASCADE,
    channel              text NOT NULL CHECK (channel IN ('whatsapp','email','sms','telegram')),
    recipient            text NOT NULL DEFAULT '',
    subject              text,
    body                 text NOT NULL DEFAULT '',
    status               text NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending','sent','simulated','failed','skipped')),
    provider             text,
    provider_message_id  text,
    error                text,
    attempts             integer NOT NULL DEFAULT 0,
    sent_at              timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE crm_multi.campaign_deliveries IS 'Fila de envios: 1 por lead x canal, com conteudo renderizado no enfileiramento.';
COMMENT ON COLUMN crm_multi.campaign_deliveries.status IS 'skipped = sem contato para o canal ou opt-out; simulated = provedor nao configurado (dry-run registrado).';

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_deliveries_campaign_lead_channel
    ON crm_multi.campaign_deliveries(campaign_id, lead_id, channel);
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_campaign_status
    ON crm_multi.campaign_deliveries(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_campaign_channel
    ON crm_multi.campaign_deliveries(campaign_id, channel);
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_lead_id ON crm_multi.campaign_deliveries(lead_id);
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_pending
    ON crm_multi.campaign_deliveries(created_at) WHERE status = 'pending';

DROP TRIGGER IF EXISTS trg_campaigns_updated_at ON crm_multi.campaigns;
CREATE TRIGGER trg_campaigns_updated_at BEFORE UPDATE ON crm_multi.campaigns
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();

DROP TRIGGER IF EXISTS trg_campaign_deliveries_updated_at ON crm_multi.campaign_deliveries;
CREATE TRIGGER trg_campaign_deliveries_updated_at BEFORE UPDATE ON crm_multi.campaign_deliveries
    FOR EACH ROW EXECUTE FUNCTION crm_multi.set_updated_at();
