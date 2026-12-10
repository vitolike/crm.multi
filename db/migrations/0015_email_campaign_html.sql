-- ============================================================================
-- 0015: HTML por entrega nas campanhas de e-mail (editor visual).
-- Idempotente. Aplicar com: npm run db:migrate
-- O documento editável (blocos) e o HTML compilado vivem em
-- campaigns.templates->'email' (jsonb) — esta migration só adiciona o
-- HTML já renderizado por lead em campaign_deliveries.html.
-- ============================================================================

ALTER TABLE crm_multi.campaign_deliveries
    ADD COLUMN IF NOT EXISTS html text;
