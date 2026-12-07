-- CX Suite sobre o CRM Multi (adaptacao da especificacao "Plataforma Unificada
-- de Atendimento, Conhecimento, Automacao e Marketing"):
--   tenant = companies (company_id em todas as tabelas cx_*), cliente/contato
--   unificado = leads existente, inbox de chat = chat_conversations (0009),
--   campanhas/provedores existentes (0004/0005) sao reutilizados (M5/M7).
-- Idempotente: CREATE TABLE/INDEX IF NOT EXISTS.

-- ---------------------------------------------------------------- tickets (M1)
CREATE TABLE IF NOT EXISTS crm_multi.cx_tickets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  niche_id            uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
  lead_id             uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
  conversation_id     uuid REFERENCES crm_multi.chat_conversations(id) ON DELETE SET NULL,
  subject             text NOT NULL,
  description         text NOT NULL DEFAULT '',
  status              text NOT NULL DEFAULT 'new',
  priority            text NOT NULL DEFAULT 'normal',
  channel             text NOT NULL DEFAULT 'web_form',
  queue_id            text,
  assignee_id         text,
  tags                jsonb NOT NULL DEFAULT '[]'::jsonb,
  sentiment           double precision NOT NULL DEFAULT 0,
  first_response_due  timestamptz,
  resolution_due      timestamptz,
  first_responded_at  timestamptz,
  resolved_at         timestamptz,
  csat                integer,
  viewing_by          jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz
);
CREATE INDEX IF NOT EXISTS idx_cx_tickets_company_status ON crm_multi.cx_tickets (company_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cx_tickets_company_channel ON crm_multi.cx_tickets (company_id, channel);
CREATE INDEX IF NOT EXISTS idx_cx_tickets_lead ON crm_multi.cx_tickets (lead_id);
CREATE INDEX IF NOT EXISTS idx_cx_tickets_assignee ON crm_multi.cx_tickets (assignee_id);

CREATE TABLE IF NOT EXISTS crm_multi.cx_ticket_messages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  ticket_id           uuid NOT NULL REFERENCES crm_multi.cx_tickets(id) ON DELETE CASCADE,
  direction           text NOT NULL DEFAULT 'in',
  author              text NOT NULL DEFAULT '',
  body                text NOT NULL DEFAULT '',
  channel             text NOT NULL DEFAULT 'email',
  channel_message_id  text,
  attachments         jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_internal         boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_msg_ticket_created ON crm_multi.cx_ticket_messages (ticket_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cx_msg_channel_dedup
  ON crm_multi.cx_ticket_messages (company_id, channel_message_id)
  WHERE channel_message_id IS NOT NULL AND channel_message_id <> '';

CREATE TABLE IF NOT EXISTS crm_multi.cx_ticket_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  ticket_id   uuid NOT NULL REFERENCES crm_multi.cx_tickets(id) ON DELETE CASCADE,
  type        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor       text NOT NULL DEFAULT 'system',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_ticket_events_ticket ON crm_multi.cx_ticket_events (ticket_id, created_at);

-- ------------------------------------------------------------- conhecimento (M2)
CREATE TABLE IF NOT EXISTS crm_multi.cx_kb_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  parent_id   uuid REFERENCES crm_multi.cx_kb_categories(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_articles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  niche_id    uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  category_id uuid REFERENCES crm_multi.cx_kb_categories(id) ON DELETE SET NULL,
  tags        jsonb NOT NULL DEFAULT '[]'::jsonb,
  language    text NOT NULL DEFAULT 'pt-BR',
  status      text NOT NULL DEFAULT 'draft',
  version     integer NOT NULL DEFAULT 1,
  visibility  text NOT NULL DEFAULT 'public',
  views       integer NOT NULL DEFAULT 0,
  helpful     integer NOT NULL DEFAULT 0,
  not_helpful integer NOT NULL DEFAULT 0,
  embedding   jsonb NOT NULL DEFAULT '[]'::jsonb,
  publish_at  timestamptz,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_cx_articles_company_status ON crm_multi.cx_articles (company_id, status);
CREATE TABLE IF NOT EXISTS crm_multi.cx_article_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  article_id  uuid NOT NULL REFERENCES crm_multi.cx_articles(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_article_feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  article_id  uuid NOT NULL REFERENCES crm_multi.cx_articles(id) ON DELETE CASCADE,
  helpful     boolean NOT NULL,
  comment     text NOT NULL DEFAULT '',
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_ticket_article_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  ticket_id   uuid NOT NULL REFERENCES crm_multi.cx_tickets(id) ON DELETE CASCADE,
  article_id  uuid NOT NULL REFERENCES crm_multi.cx_articles(id) ON DELETE CASCADE,
  resolved    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------- automacao/roteamento (M3)
CREATE TABLE IF NOT EXISTS crm_multi.cx_queues (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  skill       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_agent_profiles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  user_id     text NOT NULL,
  skills      jsonb NOT NULL DEFAULT '[]'::jsonb,
  capacity    integer NOT NULL DEFAULT 10,
  shift       text NOT NULL DEFAULT 'business',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_routing_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  priority    integer NOT NULL DEFAULT 100,
  condition   text NOT NULL DEFAULT '',
  actions     jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_rules_company_priority ON crm_multi.cx_routing_rules (company_id, priority);
CREATE TABLE IF NOT EXISTS crm_multi.cx_workflows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  definition  jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_workflow_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  workflow_id uuid NOT NULL REFERENCES crm_multi.cx_workflows(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'running',
  logs        jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts    integer NOT NULL DEFAULT 0,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_approvals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  subject_type  text NOT NULL,
  subject_id    text NOT NULL,
  approvers     jsonb NOT NULL DEFAULT '[]'::jsonb,
  current_level integer NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'pending',
  decisions     jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------- IA (M4)
CREATE TABLE IF NOT EXISTS crm_multi.cx_bots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name            text NOT NULL,
  system_prompt   text NOT NULL DEFAULT '',
  min_confidence  double precision NOT NULL DEFAULT 0.12,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_faq_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  bot_id      uuid REFERENCES crm_multi.cx_bots(id) ON DELETE SET NULL,
  question    text NOT NULL,
  answer      text NOT NULL DEFAULT '',
  article_id  uuid REFERENCES crm_multi.cx_articles(id) ON DELETE SET NULL,
  variations  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_bot_conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  bot_id      uuid REFERENCES crm_multi.cx_bots(id) ON DELETE SET NULL,
  lead_id     uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
  messages    jsonb NOT NULL DEFAULT '[]'::jsonb,
  contained   boolean NOT NULL DEFAULT false,
  cost        double precision NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_ai_configs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  provider      text NOT NULL DEFAULT 'mock',
  model         text NOT NULL DEFAULT 'mock-1',
  temperature   double precision NOT NULL DEFAULT 0.3,
  token_budget  integer NOT NULL DEFAULT 100000,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_transcriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  ticket_id   uuid REFERENCES crm_multi.cx_tickets(id) ON DELETE SET NULL,
  lead_id     uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
  segments    jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary     text NOT NULL DEFAULT '',
  consent     boolean NOT NULL DEFAULT false,
  entities    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------- marketing: jornadas/scoring (M5)
CREATE TABLE IF NOT EXISTS crm_multi.cx_journeys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  niche_id    uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
  name        text NOT NULL,
  definition  jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'draft',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_journey_enrollments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  journey_id    uuid NOT NULL REFERENCES crm_multi.cx_journeys(id) ON DELETE CASCADE,
  lead_id       uuid NOT NULL REFERENCES crm_multi.leads(id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'active',
  current_step  integer NOT NULL DEFAULT 0,
  executions    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_journey_enroll_lead ON crm_multi.cx_journey_enrollments (lead_id);
CREATE TABLE IF NOT EXISTS crm_multi.cx_lead_scoring_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  condition   jsonb NOT NULL DEFAULT '{}'::jsonb,
  points      integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_email_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  delivery_id uuid REFERENCES crm_multi.campaign_deliveries(id) ON DELETE SET NULL,
  lead_id     uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
  type        text NOT NULL,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_email_events_company_type ON crm_multi.cx_email_events (company_id, type, created_at DESC);

-- -------------------------------------------------- personalizacao/segmentos (M6)
CREATE TABLE IF NOT EXISTS crm_multi.cx_segments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  niche_id      uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
  name          text NOT NULL,
  definition    jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_dynamic    boolean NOT NULL DEFAULT true,
  member_ids    jsonb NOT NULL DEFAULT '[]'::jsonb,
  member_count  integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_content_variants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  segment_id     uuid REFERENCES crm_multi.cx_segments(id) ON DELETE SET NULL,
  subject        text NOT NULL DEFAULT '',
  body           text NOT NULL DEFAULT '',
  cta            text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'draft',
  prompt_version text NOT NULL DEFAULT 'v1',
  ai_generated   boolean NOT NULL DEFAULT true,
  ab_group       text NOT NULL DEFAULT 'A',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_multi.cx_ab_tests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name          text NOT NULL,
  variant_a_id  uuid NOT NULL REFERENCES crm_multi.cx_content_variants(id) ON DELETE CASCADE,
  variant_b_id  uuid NOT NULL REFERENCES crm_multi.cx_content_variants(id) ON DELETE CASCADE,
  metric        text NOT NULL DEFAULT 'click',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- -------------------------------------------- transversais: outbox/audit/flags/alertas (M7 + §1.2)
CREATE TABLE IF NOT EXISTS crm_multi.cx_outbox_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  type        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  published   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_outbox_unpublished ON crm_multi.cx_outbox_events (published, created_at);
CREATE TABLE IF NOT EXISTS crm_multi.cx_audit_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  actor       text NOT NULL DEFAULT 'system',
  action      text NOT NULL,
  entity      text NOT NULL DEFAULT '',
  entity_id   text NOT NULL DEFAULT '',
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cx_audit_company_created ON crm_multi.cx_audit_log (company_id, created_at DESC);
CREATE TABLE IF NOT EXISTS crm_multi.cx_feature_flags (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  key         text NOT NULL,
  enabled     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cx_flags_company_key ON crm_multi.cx_feature_flags (company_id, key);
CREATE TABLE IF NOT EXISTS crm_multi.cx_alert_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  metric      text NOT NULL,
  threshold   double precision NOT NULL DEFAULT 0,
  comparator  text NOT NULL DEFAULT '<',
  channel     text NOT NULL DEFAULT 'email',
  created_at  timestamptz NOT NULL DEFAULT now()
);
