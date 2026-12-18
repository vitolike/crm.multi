-- ============================================================================
-- Automação de CRM & Gamificação — camada de spec v2 (migration 0017)
--
-- Complementa o módulo iGaming (0011) com os requisitos da especificação
-- "Plataforma de Automação de CRM & Gamificação (iGaming)":
--
--   1. ig_players: autoexclusão (jogo responsável — bloqueio obrigatório
--      antes de QUALQUER envio), score/cluster RFM (segmentação RFM 1-5 com
--      clusters Champions/Loyal/At Risk/Hibernating) e marca de anonimização
--      (LGPD/GDPR right to be forgotten).
--   2. ig_inbox_messages: Caixa de Entrada integrada do jogador — entrega
--      persistente (canal popup/inbox), listagem, leitura, badge de não lidas
--      e expiração opcional.
--   3. ig_message_events: interações por mensagem (OPENED/CLICKED/READ/
--      DISMISSED/CONVERTED) alimentando funil, tracking de e-mail (pixel +
--      link wrapping), atribuição de conversão (depósito em até 24h) e
--      métricas por variante A/B (uplift vs. controle).
--   4. ig_segment_imports: importação assíncrona de segmento via CSV
--      (job_id, contagens, relatório de erros, expiração opcional).
--
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

-- ---------------------------------------------------------------- 1. players
alter table crm_multi.ig_players
  add column if not exists self_excluded boolean not null default false;
alter table crm_multi.ig_players
  add column if not exists rfm_score text not null default '';
alter table crm_multi.ig_players
  add column if not exists rfm_cluster text not null default '';
alter table crm_multi.ig_players
  add column if not exists anonymized_at timestamp with time zone;

-- ------------------------------------------------------- 2. inbox do jogador
create table if not exists crm_multi.ig_inbox_messages (
    id            uuid primary key default gen_random_uuid(),
    company_id    uuid not null references crm_multi.companies(id) on delete cascade,
    player_id     uuid not null references crm_multi.ig_players(id) on delete cascade,
    message_id    uuid references crm_multi.ig_messages(id) on delete set null,
    channel       text not null default 'inbox'
                    check (channel in ('inbox', 'popup')),
    title         text not null default '',
    body          text not null default '',
    cta_url       text not null default '',
    cta_label     text not null default '',
    is_read       boolean not null default false,
    read_at       timestamp with time zone,
    is_dismissed  boolean not null default false,
    dismissed_at  timestamp with time zone,
    expires_at    timestamp with time zone,
    meta          jsonb not null default '{}'::jsonb,
    created_at    timestamp with time zone not null default now()
);

create index if not exists idx_ig_inbox_player_created
  on crm_multi.ig_inbox_messages (player_id, created_at desc);
create index if not exists idx_ig_inbox_company_created
  on crm_multi.ig_inbox_messages (company_id, created_at desc);

-- -------------------------------------------------- 3. interações/analytics
create table if not exists crm_multi.ig_message_events (
    id            uuid primary key default gen_random_uuid(),
    company_id    uuid not null references crm_multi.companies(id) on delete cascade,
    message_id    uuid not null references crm_multi.ig_messages(id) on delete cascade,
    player_id     uuid not null references crm_multi.ig_players(id) on delete cascade,
    -- opened | clicked | delivered | read | dismissed | converted
    action        text not null
                    check (action in ('opened', 'clicked', 'delivered', 'read', 'dismissed', 'converted')),
    amount        numeric(18,4),
    meta          jsonb not null default '{}'::jsonb,
    created_at    timestamp with time zone not null default now()
);

create index if not exists idx_ig_message_events_message
  on crm_multi.ig_message_events (message_id, created_at desc);
create index if not exists idx_ig_message_events_player
  on crm_multi.ig_message_events (player_id, created_at desc);
create index if not exists idx_ig_message_events_company_action
  on crm_multi.ig_message_events (company_id, action, created_at desc);

-- ------------------------------------------- 4. importação CSV de segmento
create table if not exists crm_multi.ig_segment_imports (
    id              uuid primary key default gen_random_uuid(),
    company_id      uuid not null references crm_multi.companies(id) on delete cascade,
    name            text not null,
    segment_id      uuid references crm_multi.ig_segments(id) on delete set null,
    -- queued | processing | completed | failed | expired
    status          text not null default 'queued'
                      check (status in ('queued', 'processing', 'completed', 'failed', 'expired')),
    total_rows      integer not null default 0,
    imported_rows   integer not null default 0,
    failed_rows     integer not null default 0,
    -- staging das linhas pendentes (processamento em chunks retomável,
    -- mesmo padrão de lead_imports); esvaziado conforme processado
    rows            jsonb not null default '[]'::jsonb,
    errors          jsonb not null default '[]'::jsonb,
    expires_at      timestamp with time zone,
    created_by      text,
    created_at      timestamp with time zone not null default now(),
    updated_at      timestamp with time zone not null default now()
);

create index if not exists idx_ig_segment_imports_company
  on crm_multi.ig_segment_imports (company_id, created_at desc);