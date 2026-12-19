-- ============================================================================
-- iGaming spec v2 — complementos (migration 0019)
--
-- Fecha três lacunas da Especificação Técnica de Automação de CRM &
-- Gamificação (iGaming) que a migration 0017 não cobriu:
--
--   1. Short links rastreáveis p/ SMS (spec 2.4.2): cada URL do corpo do SMS
--      vira /api/v1/s/<code>; o clique conta (ig_short_links.clicks) e vira
--      interação CLICKED da mensagem antes do redirect 302.
--   2. Config de pop-up (spec 2.4.4): posição, temporizador (auto-fechar) e
--      imagem em ig_inbox_messages — emitidos pelo stream SSE e pela inbox.
--   3. Banners dinâmicos (spec 2.5): servidos por jogador conforme segmento,
--      slot, janela de veiculação e prioridade.
--
-- Idempotente.
-- ============================================================================

SET search_path = crm_multi, public;

-- ------------------------------------------- 1. short links rastreáveis (SMS)
create table if not exists crm_multi.ig_short_links (
    id           uuid primary key default gen_random_uuid(),
    company_id   uuid not null references crm_multi.companies(id) on delete cascade,
    message_id   uuid not null references crm_multi.ig_messages(id) on delete cascade,
    player_id    uuid not null references crm_multi.ig_players(id) on delete cascade,
    -- código público/inevadiável usado na URL curta (/api/v1/s/<code>)
    short_code   text not null,
    target_url   text not null,
    clicks       integer not null default 0,
    created_at   timestamp with time zone not null default now()
);

create unique index if not exists uq_ig_short_links_code
  on crm_multi.ig_short_links (short_code);
create index if not exists idx_ig_short_links_message
  on crm_multi.ig_short_links (message_id);

-- ------------------------------------------------ 2. config de pop-up (0017+)
alter table crm_multi.ig_inbox_messages
  add column if not exists position text not null default 'bottom-right';
alter table crm_multi.ig_inbox_messages
  add column if not exists timer_seconds integer;
alter table crm_multi.ig_inbox_messages
  add column if not exists image_url text not null default '';

-- ------------------------------------------------------ 3. banners dinâmicos
create table if not exists crm_multi.ig_banners (
    id          uuid primary key default gen_random_uuid(),
    company_id  uuid not null references crm_multi.companies(id) on delete cascade,
    name        text not null,
    -- slot de exibição no front do jogador (home, cashier, lobby, ...)
    slot        text not null default 'home',
    -- null = todos os jogadores; senão, segmento (avaliação na hora)
    segment_id  uuid references crm_multi.ig_segments(id) on delete set null,
    title       text not null default '',
    subtitle    text not null default '',
    image_url   text not null default '',
    link_url    text not null default '',
    background_color text not null default '',
    priority    integer not null default 0,
    starts_at   timestamp with time zone,
    ends_at     timestamp with time zone,
    is_active   boolean not null default true,
    created_by  text,
    created_at  timestamp with time zone not null default now(),
    updated_at  timestamp with time zone not null default now()
);

create index if not exists idx_ig_banners_company_slot
  on crm_multi.ig_banners (company_id, slot, is_active);