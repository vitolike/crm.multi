-- 0011_igaming_engagement.sql
-- Plataforma de Engajamento e Retenção para iGaming (módulos 1-6 da spec).
-- Adaptacao a stack existente: tenant = companies.id (company_id em todas as
-- tabelas ig_*), jogador = leads (contato) + ig_players (perfil de jogo),
-- event bus = event store Postgres (ig_events) + disparo sincrono no ingest,
-- fila/tempo real = jobs retomaveis (POST /igaming/dispatch) + SSE de ranking.
-- Idempotente: pode ser reaplicada sem erro (IF NOT EXISTS / DO NOTHING).

create schema if not exists crm_multi;

-- ---------------------------------------------------------------- jogadores
create table if not exists crm_multi.ig_players (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  lead_id uuid references crm_multi.leads(id) on delete set null,
  external_player_id text not null,
  country text not null default '',
  currency text not null default 'BRL',
  language text not null default 'pt-BR',
  timezone text not null default 'America/Sao_Paulo',
  kyc_status text not null default 'unknown',
  vip_tier text not null default 'bronze',
  level integer not null default 1,
  xp numeric(18,4) not null default 0,
  points numeric(18,4) not null default 0, -- cache; ledger e a fonte da verdade
  tags jsonb not null default '[]'::jsonb,
  attributes jsonb not null default '{}'::jsonb,
  consents jsonb not null default '{}'::jsonb, -- {email:true,...,all:true}
  churn_risk double precision,
  ltv_prediction numeric(18,4),
  anomaly_score double precision,
  next_best_action text,
  last_seen_at timestamptz,
  first_deposit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_players_company_external
  on crm_multi.ig_players(company_id, external_player_id);
create unique index if not exists uq_ig_players_company_lead
  on crm_multi.ig_players(company_id, lead_id) where lead_id is not null;
create index if not exists idx_ig_players_company on crm_multi.ig_players(company_id);

-- ------------------------------------------------------------- event bus/store
create table if not exists crm_multi.ig_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  event_id text not null,
  type text not null,
  player_id uuid references crm_multi.ig_players(id) on delete set null,
  lead_id uuid references crm_multi.leads(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now()
);
create unique index if not exists uq_ig_events_company_event
  on crm_multi.ig_events(company_id, event_id);
create index if not exists idx_ig_events_company_type_time
  on crm_multi.ig_events(company_id, type, occurred_at desc);
create index if not exists idx_ig_events_player_time
  on crm_multi.ig_events(player_id, occurred_at desc);

-- ------------------------------------------------------------------- ledger
create table if not exists crm_multi.ig_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  account text not null, -- points|bonus|wallet|jackpot
  amount numeric(18,4) not null, -- sinal: + credito / - debito
  balance_after numeric(18,4),
  reference_type text not null default '',
  reference_id text not null default '',
  idempotency_key text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_ledger_idem
  on crm_multi.ig_ledger_entries(company_id, idempotency_key);
create index if not exists idx_ig_ledger_player_created
  on crm_multi.ig_ledger_entries(player_id, created_at desc);

create table if not exists crm_multi.ig_audit_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  actor text not null default 'system',
  action text not null,
  entity text not null default '',
  entity_id text not null default '',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_ig_audit_company_created
  on crm_multi.ig_audit_log(company_id, created_at desc);

-- ------------------------------------------------------- modulo 1: journeys
create table if not exists crm_multi.ig_journeys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  status text not null default 'draft', -- draft|published|archived
  version integer not null default 1,
  definition jsonb not null default '{}'::jsonb, -- {trigger, nodes[], settings}
  schedule jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_journeys_company_status
  on crm_multi.ig_journeys(company_id, status);

create table if not exists crm_multi.ig_journey_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  journey_id uuid not null references crm_multi.ig_journeys(id) on delete cascade,
  version integer not null,
  definition jsonb not null default '{}'::jsonb,
  status text not null default 'published',
  created_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_journey_versions
  on crm_multi.ig_journey_versions(journey_id, version);

create table if not exists crm_multi.ig_journey_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  journey_id uuid not null references crm_multi.ig_journeys(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  state text not null default 'active', -- active|waiting|completed|failed
  current_node_id text,
  variant text,
  context jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  next_run_at timestamptz,
  waiting_for_event text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- um jogador nao pode estar em duas execucoes ativas da mesma jornada
create unique index if not exists uq_ig_journey_runs_active
  on crm_multi.ig_journey_runs(journey_id, player_id)
  where state in ('active', 'waiting');
create index if not exists idx_ig_journey_runs_due
  on crm_multi.ig_journey_runs(state, next_run_at);
create index if not exists idx_ig_journey_runs_company_created
  on crm_multi.ig_journey_runs(company_id, created_at desc);

create table if not exists crm_multi.ig_journey_event_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  run_id uuid not null references crm_multi.ig_journey_runs(id) on delete cascade,
  node_id text not null default '',
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_ig_journey_log_run
  on crm_multi.ig_journey_event_log(run_id, created_at);

-- --------------------------------------------------- modulo 1: automation rules
create table if not exists crm_multi.ig_automation_rules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  event_type text not null default '*',
  conditions jsonb not null default '{}'::jsonb, -- arvore AND/OR/NOT
  actions jsonb not null default '[]'::jsonb,
  else_actions jsonb not null default '[]'::jsonb,
  accumulator jsonb not null default '{}'::jsonb, -- {key,amount_field,window,step}
  rate_limit jsonb not null default '{}'::jsonb, -- {max_per_day}
  priority integer not null default 100,
  is_active boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_rules_company_active
  on crm_multi.ig_automation_rules(company_id, is_active, priority);

create table if not exists crm_multi.ig_rule_executions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  rule_id uuid not null references crm_multi.ig_automation_rules(id) on delete cascade,
  event_id text not null,
  player_id uuid references crm_multi.ig_players(id) on delete set null,
  matched boolean not null default false,
  effects jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_rule_executions
  on crm_multi.ig_rule_executions(company_id, rule_id, event_id);

create table if not exists crm_multi.ig_accumulators (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  rule_id uuid references crm_multi.ig_automation_rules(id) on delete cascade,
  acc_key text not null,
  "window" text not null default 'lifetime', -- session|day|week|lifetime
  period_key text not null default 'all',
  value numeric(18,4) not null default 0,
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_accumulators
  on crm_multi.ig_accumulators(company_id, player_id, acc_key, period_key);

-- -------------------------------------------------- modulo 1: segmentos/canais
create table if not exists crm_multi.ig_segments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  definition jsonb not null default '{}'::jsonb,
  is_dynamic boolean not null default true,
  member_player_ids jsonb not null default '[]'::jsonb,
  member_count integer not null default 0,
  evaluated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_segments_company
  on crm_multi.ig_segments(company_id);

create table if not exists crm_multi.ig_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  channel text not null,
  template_key text not null,
  name text not null default '',
  subject text not null default '',
  body text not null default '',
  version integer not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_templates
  on crm_multi.ig_templates(company_id, channel, template_key);

create table if not exists crm_multi.ig_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  lead_id uuid references crm_multi.leads(id) on delete set null,
  channel text not null,
  template_key text not null default '',
  subject text,
  body text not null default '',
  status text not null default 'queued', -- queued|sent|simulated|delivered|opened|clicked|failed|skipped_optout|skipped_quiet|skipped_frequency|skipped_no_recipient
  provider text,
  provider_message_id text,
  journey_run_id uuid references crm_multi.ig_journey_runs(id) on delete set null,
  fallback_from text,
  attempts integer not null default 0,
  error text,
  meta jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_messages_company_created
  on crm_multi.ig_messages(company_id, created_at desc);
create index if not exists idx_ig_messages_player_channel
  on crm_multi.ig_messages(player_id, channel, created_at desc);
create index if not exists idx_ig_messages_provider_mid
  on crm_multi.ig_messages(provider_message_id) where provider_message_id is not null;

-- ------------------------------------------------ modulo 2: missoes e niveis
create table if not exists crm_multi.ig_levels (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  level integer not null,
  xp_required numeric(18,4) not null default 0,
  reward_points numeric(18,4) not null default 0,
  badge text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_levels_company_level
  on crm_multi.ig_levels(company_id, level);

create table if not exists crm_multi.ig_missions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  kind text not null default 'daily', -- daily|weekly|seasonal|lifetime
  goal jsonb not null default '{}'::jsonb, -- {event, amount_field, filter}
  target numeric(18,4) not null default 1,
  reward_points numeric(18,4) not null default 0,
  reward_bonus_template_id uuid, -- FK tardia (bonus_templates criada abaixo)
  parent_mission_id uuid references crm_multi.ig_missions(id) on delete set null,
  claim_mode text not null default 'auto', -- auto|manual
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_missions_company_active
  on crm_multi.ig_missions(company_id, is_active);

create table if not exists crm_multi.ig_player_missions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  mission_id uuid not null references crm_multi.ig_missions(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  period_key text not null default 'all',
  progress numeric(18,4) not null default 0,
  status text not null default 'in_progress', -- in_progress|completed|claimed|expired
  expires_at timestamptz,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_player_missions
  on crm_multi.ig_player_missions(mission_id, player_id, period_key);

-- --------------------------------------------------- modulo 2: torneios
create table if not exists crm_multi.ig_tournaments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  metric text not null default 'points', -- max_bet|max_multiplier|rounds|points
  status text not null default 'draft', -- draft|active|finished|cancelled
  entry_mode text not null default 'auto', -- auto|optin|segment
  segment_id uuid references crm_multi.ig_segments(id) on delete set null,
  prizes jsonb not null default '[]'::jsonb, -- [{from,to,points,bonus_template_id,bonus_amount}]
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_tournaments_company_status
  on crm_multi.ig_tournaments(company_id, status);

create table if not exists crm_multi.ig_tournament_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  tournament_id uuid not null references crm_multi.ig_tournaments(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  score numeric(18,4) not null default 0,
  entry_count integer not null default 0,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_tournament_entries
  on crm_multi.ig_tournament_entries(tournament_id, player_id);

-- --------------------------------------------- modulo 2: medalhas e loja
create table if not exists crm_multi.ig_medals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  medal_key text not null,
  name text not null,
  description text not null default '',
  rule jsonb not null default '{}'::jsonb, -- {on:event|level|mission|tournament, ...condicoes}
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_medals_company_key
  on crm_multi.ig_medals(company_id, medal_key);

create table if not exists crm_multi.ig_player_medals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  medal_id uuid not null references crm_multi.ig_medals(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  awarded_at timestamptz not null default now()
);
create unique index if not exists uq_ig_player_medals
  on crm_multi.ig_player_medals(medal_id, player_id);

create table if not exists crm_multi.ig_store_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  kind text not null default 'bonus', -- bonus|free_spins|physical|merchandise|points
  points_cost numeric(18,4) not null default 0,
  stock integer, -- null = ilimitado
  per_player_limit integer,
  validity_days integer,
  bonus_template_id uuid, -- FK tardia
  bonus_amount numeric(18,4),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_store_items_company
  on crm_multi.ig_store_items(company_id, is_active);

create table if not exists crm_multi.ig_redemptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  item_id uuid not null references crm_multi.ig_store_items(id) on delete cascade,
  points_spent numeric(18,4) not null default 0,
  status text not null default 'pending', -- pending|approved|shipped|fulfilled|cancelled
  bonus_id uuid, -- FK tardia (ig_bonuses criada abaixo)
  idempotency_key text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_redemptions_idem
  on crm_multi.ig_redemptions(company_id, idempotency_key);
create index if not exists idx_ig_redemptions_player
  on crm_multi.ig_redemptions(player_id, created_at desc);

-- --------------------------------------------------- modulo 2: minijogos F2P
create table if not exists crm_multi.ig_minigames (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  game_key text not null, -- wheel|scratch|daily_box|spin
  name text not null,
  prizes jsonb not null default '[]'::jsonb, -- [{key,label,weight,points,bonus_template_code,bonus_amount}]
  daily_limit integer not null default 1,
  cooldown_seconds integer not null default 0,
  eligibility jsonb not null default '{}'::jsonb, -- {min_level, segment_definition}
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_minigames_company_key
  on crm_multi.ig_minigames(company_id, game_key);

create table if not exists crm_multi.ig_minigame_plays (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  minigame_id uuid not null references crm_multi.ig_minigames(id) on delete cascade,
  seed text not null,
  prize_key text not null default '',
  result jsonb not null default '{}'::jsonb,
  points_awarded numeric(18,4) not null default 0,
  bonus_id uuid, -- FK tardia
  idempotency_key text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_minigame_plays_idem
  on crm_multi.ig_minigame_plays(company_id, idempotency_key);
create index if not exists idx_ig_minigame_plays_player_time
  on crm_multi.ig_minigame_plays(player_id, created_at desc);

-- ------------------------------------------------------ modulo 3: bonus engine
create table if not exists crm_multi.ig_bonus_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  code text not null,
  name text not null default '',
  bonus_type text not null default 'deposit_percent',
  config jsonb not null default '{}'::jsonb, -- {percent,cap,fixed_amount,wagering_multiplier,expiry_days,max_win,game_contributions}
  budget_total numeric(18,4),
  budget_spent numeric(18,4) not null default 0,
  daily_cap numeric(18,4),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_bonus_templates_company_code
  on crm_multi.ig_bonus_templates(company_id, code);

create table if not exists crm_multi.ig_bonuses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  template_id uuid references crm_multi.ig_bonus_templates(id) on delete set null,
  grant_id text not null,
  bonus_type text not null default 'cashback',
  status text not null default 'issued', -- issued|activated|wagering|completed|expired|cancelled
  amount numeric(18,4) not null default 0,
  currency text not null default 'BRL',
  wagering_required numeric(18,4) not null default 0,
  wagering_done numeric(18,4) not null default 0,
  campaign_ref text not null default '',
  meta jsonb not null default '{}'::jsonb,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_bonuses_company_grant
  on crm_multi.ig_bonuses(company_id, grant_id);
create index if not exists idx_ig_bonuses_player_status
  on crm_multi.ig_bonuses(player_id, status);
create index if not exists idx_ig_bonuses_expiry
  on crm_multi.ig_bonuses(status, expires_at);

-- -------------------------------------------------------- modulo 4: jackpots
create table if not exists crm_multi.ig_jackpots (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  name text not null,
  jackpot_type text not null default 'progressive', -- progressive|fixed|network|local
  tier text not null default 'major',
  currency text not null default 'BRL',
  balance numeric(18,4) not null default 0,
  seed_amount numeric(18,4) not null default 0,
  fixed_amount numeric(18,4),
  player_contribution_pct double precision not null default 1,
  operator_contribution_pct double precision not null default 0,
  trigger_probability double precision not null default 0,
  min_win_amount numeric(18,4) not null default 0,
  status text not null default 'active',
  display_obfuscation boolean not null default false,
  jurisdiction_limits jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ig_jackpots_company_status
  on crm_multi.ig_jackpots(company_id, status);

create table if not exists crm_multi.ig_jackpot_contributions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  jackpot_id uuid not null references crm_multi.ig_jackpots(id) on delete cascade,
  player_id uuid references crm_multi.ig_players(id) on delete set null,
  bet_id text not null,
  amount numeric(18,4) not null default 0,
  source text not null default 'player', -- player|operator|seed
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_jackpot_contrib_bet
  on crm_multi.ig_jackpot_contributions(company_id, jackpot_id, bet_id);

create table if not exists crm_multi.ig_jackpot_wins (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  jackpot_id uuid not null references crm_multi.ig_jackpots(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  amount numeric(18,4) not null default 0,
  bet_id text not null default '',
  tier text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists uq_ig_jackpot_wins_bet
  on crm_multi.ig_jackpot_wins(company_id, jackpot_id, bet_id);

-- ------------------------------------------------------------ modulo 5: IA
create table if not exists crm_multi.ig_ai_models (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  model_key text not null, -- churn|ltv|next_best|anomaly
  version text not null default '1.0.0',
  status text not null default 'active', -- draft|active|archived|rolled_back
  params jsonb not null default '{}'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_ig_ai_models
  on crm_multi.ig_ai_models(company_id, model_key, version);

create table if not exists crm_multi.ig_player_scores (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references crm_multi.companies(id) on delete cascade,
  player_id uuid not null references crm_multi.ig_players(id) on delete cascade,
  model_key text not null,
  model_version text not null default '',
  score double precision not null default 0,
  features jsonb not null default '{}'::jsonb,
  explanations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_ig_scores_player_model
  on crm_multi.ig_player_scores(player_id, model_key, created_at desc);

-- FKs tardias (bonus referenciados por missoes/loja/minijogos acima)
do $$
begin
  if not exists (select 1 from information_schema.table_constraints
                 where constraint_name = 'fk_ig_missions_bonus_template'
                   and table_schema = 'crm_multi') then
    alter table crm_multi.ig_missions
      add constraint fk_ig_missions_bonus_template
      foreign key (reward_bonus_template_id)
      references crm_multi.ig_bonus_templates(id) on delete set null;
  end if;
  if not exists (select 1 from information_schema.table_constraints
                 where constraint_name = 'fk_ig_store_items_bonus_template'
                   and table_schema = 'crm_multi') then
    alter table crm_multi.ig_store_items
      add constraint fk_ig_store_items_bonus_template
      foreign key (bonus_template_id)
      references crm_multi.ig_bonus_templates(id) on delete set null;
  end if;
  if not exists (select 1 from information_schema.table_constraints
                 where constraint_name = 'fk_ig_redemptions_bonus'
                   and table_schema = 'crm_multi') then
    alter table crm_multi.ig_redemptions
      add constraint fk_ig_redemptions_bonus
      foreign key (bonus_id)
      references crm_multi.ig_bonuses(id) on delete set null;
  end if;
  if not exists (select 1 from information_schema.table_constraints
                 where constraint_name = 'fk_ig_minigame_plays_bonus'
                   and table_schema = 'crm_multi') then
    alter table crm_multi.ig_minigame_plays
      add constraint fk_ig_minigame_plays_bonus
      foreign key (bonus_id)
      references crm_multi.ig_bonuses(id) on delete set null;
  end if;
end $$;
