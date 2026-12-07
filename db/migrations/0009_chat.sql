-- Chat estilo ManyChat: fluxos, conversas, mensagens, canais, gatilhos de
-- crescimento, base de conhecimento da IA, tags/automacoes, sequences,
-- agendamento de fluxos (no Delay) e transmissoes (broadcasts).
-- Idempotente: pode ser reaplicada (migrate.mjs roda todas as migrations).

-- ---------------------------------------------------------------------------
-- Leads: identidade multicanal do contato
-- ---------------------------------------------------------------------------
ALTER TABLE crm_multi.leads ADD COLUMN IF NOT EXISTS channel_user_id text;
ALTER TABLE crm_multi.leads ADD COLUMN IF NOT EXISTS chat_channel text;
ALTER TABLE crm_multi.leads ADD COLUMN IF NOT EXISTS first_interaction_at timestamptz;
ALTER TABLE crm_multi.leads ADD COLUMN IF NOT EXISTS last_interaction_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_leads_company_channel_user
  ON crm_multi.leads (company_id, channel_user_id)
  WHERE channel_user_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Fluxos de conversa
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_flows (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  niche_id       uuid REFERENCES crm_multi.niches(id) ON DELETE SET NULL,
  name           text NOT NULL,
  description    text,
  definition     jsonb NOT NULL DEFAULT '{}'::jsonb,
  trigger_type   text NOT NULL DEFAULT 'manual',
  trigger_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active      boolean NOT NULL DEFAULT true,
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_flows_company ON crm_multi.chat_flows (company_id);
CREATE INDEX IF NOT EXISTS idx_chat_flows_company_active ON crm_multi.chat_flows (company_id, is_active);

-- ---------------------------------------------------------------------------
-- Conversas (Inbox)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_conversations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  lead_id         uuid REFERENCES crm_multi.leads(id) ON DELETE SET NULL,
  flow_id         uuid REFERENCES crm_multi.chat_flows(id) ON DELETE SET NULL,
  channel         text NOT NULL DEFAULT 'web',
  channel_user_id text NOT NULL,
  mode            text NOT NULL DEFAULT 'flow',
  status          text NOT NULL DEFAULT 'open',
  priority        text NOT NULL DEFAULT 'normal',
  assigned_to     text,
  bot_paused      boolean NOT NULL DEFAULT false,
  handoff         boolean NOT NULL DEFAULT false,
  flow_state      jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_message_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_conv_company_channel_user
  ON crm_multi.chat_conversations (company_id, channel, channel_user_id);
CREATE INDEX IF NOT EXISTS idx_chat_conv_company_status ON crm_multi.chat_conversations (company_id, status);
CREATE INDEX IF NOT EXISTS idx_chat_conv_company_lastmsg ON crm_multi.chat_conversations (company_id, last_message_at);
CREATE INDEX IF NOT EXISTS idx_chat_conv_lead ON crm_multi.chat_conversations (lead_id);

-- ---------------------------------------------------------------------------
-- Mensagens
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_messages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id     uuid NOT NULL REFERENCES crm_multi.chat_conversations(id) ON DELETE CASCADE,
  role                text NOT NULL,
  content             text NOT NULL,
  channel             text,
  channel_message_id  text,
  meta                jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_msg_conv_created ON crm_multi.chat_messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_msg_role ON crm_multi.chat_messages (role);

-- ---------------------------------------------------------------------------
-- Conexoes de canal
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_channel_connections (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  channel        text NOT NULL,
  status         text NOT NULL DEFAULT 'disconnected',
  external_id    text,
  access_token   text,
  webhook_secret text,
  config         jsonb NOT NULL DEFAULT '{}'::jsonb,
  connected_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_channel_company_channel
  ON crm_multi.chat_channel_connections (company_id, channel);

-- ---------------------------------------------------------------------------
-- Gatilhos de crescimento
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_growth_triggers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  type        text NOT NULL,
  name        text NOT NULL DEFAULT '',
  channel     text NOT NULL DEFAULT 'web',
  enabled     boolean NOT NULL DEFAULT true,
  flow_id     uuid REFERENCES crm_multi.chat_flows(id) ON DELETE SET NULL,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_triggers_company_enabled ON crm_multi.chat_growth_triggers (company_id, enabled);
CREATE INDEX IF NOT EXISTS idx_chat_triggers_type ON crm_multi.chat_growth_triggers (type);

-- ---------------------------------------------------------------------------
-- Base de conhecimento da IA
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_knowledge_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT '',
  source_type text NOT NULL DEFAULT 'text',
  url         text,
  content     text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_knowledge_company ON crm_multi.chat_knowledge_entries (company_id);

-- ---------------------------------------------------------------------------
-- Tags (definicoes) e automacoes por tag
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_tag_defs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  color       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_tag_defs_company_name
  ON crm_multi.chat_tag_defs (company_id, name);

CREATE TABLE IF NOT EXISTS crm_multi.chat_tag_automations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  tag_name       text NOT NULL,
  action_type    text NOT NULL DEFAULT 'webhook',
  action_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled        boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_tag_auto_company_tag ON crm_multi.chat_tag_automations (company_id, tag_name);

-- ---------------------------------------------------------------------------
-- Sequences (campanhas de gotejamento) e inscricoes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_sequences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text,
  steps       jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_sequences_company ON crm_multi.chat_sequences (company_id);

CREATE TABLE IF NOT EXISTS crm_multi.chat_sequence_enrollments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  sequence_id  uuid NOT NULL REFERENCES crm_multi.chat_sequences(id) ON DELETE CASCADE,
  lead_id      uuid NOT NULL REFERENCES crm_multi.leads(id) ON DELETE CASCADE,
  current_step integer NOT NULL DEFAULT 0,
  next_send_at timestamptz,
  status       text NOT NULL DEFAULT 'active',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_seq_enroll_due ON crm_multi.chat_sequence_enrollments (next_send_at, status);
CREATE INDEX IF NOT EXISTS idx_chat_seq_enroll_lead ON crm_multi.chat_sequence_enrollments (lead_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_seq_enroll_seq_lead
  ON crm_multi.chat_sequence_enrollments (sequence_id, lead_id);

-- ---------------------------------------------------------------------------
-- Agendamento de retomada de fluxos (no Delay)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_flow_schedules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES crm_multi.chat_conversations(id) ON DELETE CASCADE,
  next_node       text NOT NULL,
  resume_at       timestamptz NOT NULL,
  context         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_flow_schedules_due ON crm_multi.chat_flow_schedules (resume_at);

-- ---------------------------------------------------------------------------
-- Transmissoes (broadcasts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_multi.chat_broadcasts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES crm_multi.companies(id) ON DELETE CASCADE,
  name            text NOT NULL,
  message         jsonb NOT NULL DEFAULT '{}'::jsonb,
  channels        jsonb NOT NULL DEFAULT '[]'::jsonb,
  segment         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'draft',
  scheduled_at    timestamptz,
  sent_at         timestamptz,
  recipient_count integer NOT NULL DEFAULT 0,
  delivered_count integer NOT NULL DEFAULT 0,
  read_count      integer NOT NULL DEFAULT 0,
  replied_count   integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_broadcasts_company ON crm_multi.chat_broadcasts (company_id);
CREATE INDEX IF NOT EXISTS idx_chat_broadcasts_company_status ON crm_multi.chat_broadcasts (company_id, status);
