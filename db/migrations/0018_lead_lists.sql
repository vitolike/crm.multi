-- ============================================================================
-- Módulo Listas — top de movimentação dos leads (migration 0018)
--
-- Listas RUNKADAS de leads por movimentação (depósitos, jogadas, valores,
-- última atividade) sobre os campos de movimento importados no metadata
-- (mov_qtd_depositos, mov_qtd_jogadas, mov_total_deposito_brl,
-- mov_total_apostado_brl, mov_ultima_jogada_em, mov_ultimo_deposito_em...).
--
-- Os membros das listas são calculados NA HORA (a base é grande e o snapshot
-- ficaria defasado); a tabela lead_lists guarda apenas as LISTAS SALVAS
-- (definições reutilizáveis: métrica, janela, filtros).
--
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

create table if not exists crm_multi.lead_lists (
    id           uuid primary key default gen_random_uuid(),
    -- null = lista global (todas as empresas); o módulo opera por empresa
    company_id   uuid references crm_multi.companies(id) on delete cascade,
    name         text not null,
    description  text not null default '',
    -- chave do catálogo em src/lib/lists.ts (LIST_METRICS):
    -- score_geral | depositos_qtd | depositos_total_brl | jogadas_qtd |
    -- apostado_total_brl | ultima_jogada | ultimo_deposito
    metric       text not null default 'score_geral',
    -- janela (dias) para métricas de recência (ultima_jogada/ultimo_deposito);
    -- null = todo o período. Métricas de total são acumulado vitalício
    -- (snapshot importado), então a janela não se aplica a elas.
    window_days  integer,
    -- filtros extras: { status, niche_id, faixa, q }
    filters      jsonb not null default '{}'::jsonb,
    created_by   text,
    created_at   timestamp with time zone not null default now(),
    updated_at   timestamp with time zone not null default now()
);

create index if not exists idx_lead_lists_company
  on crm_multi.lead_lists (company_id, created_at desc);

-- ----------------------------------------------------------------------------
-- RUNBOOK (opcional — rode manualmente quando fizer sentido):
-- Sem índices, o top-N varre a tabela de leads (2M+ linhas: ~3-6s no banco
-- remoto). Para deixar o ranking instantâneo, crie índices de expressão
-- (CONCURRENTLY não trava escrita; rode FORA de transação, ex.: psql):
--
--   create index concurrently if not exists idx_leads_mov_qtd_depositos
--     on crm_multi.leads (((metadata->>'mov_qtd_depositos')::numeric))
--     where metadata ? 'mov_qtd_depositos';
--   create index concurrently if not exists idx_leads_mov_qtd_jogadas
--     on crm_multi.leads (((metadata->>'mov_qtd_jogadas')::numeric))
--     where metadata ? 'mov_qtd_jogadas';
--   create index concurrently if not exists idx_leads_mov_total_deposito_brl
--     on crm_multi.leads (((metadata->>'mov_total_deposito_brl')::numeric))
--     where metadata ? 'mov_total_deposito_brl';
--   create index concurrently if not exists idx_leads_mov_total_apostado_brl
--     on crm_multi.leads (((metadata->>'mov_total_apostado_brl')::numeric))
--     where metadata ? 'mov_total_apostado_brl';
--   create index concurrently if not exists idx_leads_mov_ultima_jogada
--     on crm_multi.leads (((metadata->>'mov_ultima_jogada_em')::timestamptz))
--     where metadata ? 'mov_ultima_jogada_em';
-- ----------------------------------------------------------------------------