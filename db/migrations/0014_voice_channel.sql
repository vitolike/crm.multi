-- ============================================================================
-- 0014: Canal "voice" (torpedo de voz Pushfy) nas entregas de campanha.
-- Idempotente. Aplicar com: npm run db:migrate
-- O disparo usa o endpoint /webapi da Pushfy com messages[].audio = nome do
-- audio previamente cadastrado (POST /audio); ver lib/campaign-providers.ts.
-- ============================================================================

ALTER TABLE crm_multi.campaign_deliveries
    DROP CONSTRAINT IF EXISTS campaign_deliveries_channel_check,
    ADD CONSTRAINT campaign_deliveries_channel_check
        CHECK (channel IN ('whatsapp', 'email', 'sms', 'telegram', 'voice'));
