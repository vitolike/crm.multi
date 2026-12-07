-- ============================================================================
-- 0008: Indices de listagem e busca em leads.
-- Idempotente (IF NOT EXISTS). Aplicar com: npm run db:migrate
--
--  * Composto (company_id, status, created_at DESC): listagem paginada por
--    empresa+status ordenada por criada_em (services.ts) faz index scan em
--    vez de sort sobre a tabela inteira. Substitui idx_leads_company_status
--    (mesmo prefixo, redundante) e torna idx_leads_created_at desnecessario
--    nas consultas com company_id — mantido por seguranca nas sem filtro.
--  * pg_trgm (GIN) em name/email/phone/cpf/document: a busca usa
--    ILIKE '%termo%' (services.ts/campaigns.ts), que nenhum btree atende;
--    trigram permite index scan com o termo em qualquer posicao.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE INDEX IF NOT EXISTS idx_leads_company_status_created
    ON crm_multi.leads(company_id, status, created_at DESC);
DROP INDEX IF EXISTS crm_multi.idx_leads_company_status;

CREATE INDEX IF NOT EXISTS idx_leads_name_trgm
    ON crm_multi.leads USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_email_trgm
    ON crm_multi.leads USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_phone_trgm
    ON crm_multi.leads USING gin (phone gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_cpf_trgm
    ON crm_multi.leads USING gin (cpf gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_document_trgm
    ON crm_multi.leads USING gin (document gin_trgm_ops);
