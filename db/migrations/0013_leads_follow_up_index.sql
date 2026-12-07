-- ============================================================================
-- 0013: Indice parcial do follow-up do dashboard (getStats em services.ts).
-- Idempotente (IF NOT EXISTS). Aplicar com: npm run db:migrate
--
-- A consulta de follow-ups filtra/ordena por (metadata->>'follow_up_at');
-- sem este indice ela faz seq scan da tabela inteira de leads a cada carga
-- do dashboard. Parcial (so quem tem a chave) = indice minusculo.
-- Em tabela grande, prefira criar com CREATE INDEX CONCURRENTLY fora do
-- migrate (que roda em transacao) para nao bloquear escritas.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_leads_follow_up_at
    ON crm_multi.leads ((metadata->>'follow_up_at'))
    WHERE metadata ? 'follow_up_at';

-- Agregados do dashboard (getStats): GROUP BY status, niche_id escopado
-- pela empresa. Covering p/ index-only scan (sem tocar o heap de 3,6 GB);
-- com poucos status/nichos o dedup do btree deixa o indice minusculo.
-- Apos criar em tabela grande ja populada, rode VACUUM crm_multi.leads
-- para popular o visibility map (senao o planner ignora o index-only).
CREATE INDEX IF NOT EXISTS idx_leads_company_status_niche
    ON crm_multi.leads (company_id, status, niche_id);
