-- ============================================================================
-- 0007: Eventos do funil dos wizards de cadastro (wizard_events).
-- Idempotente (IF NOT EXISTS). Aplicar com: npm run db:migrate
--
-- Privacidade: guarda apenas form_id/etapa, NOMES de campos com erro e
-- durações — nunca valores digitados nem conteúdo de mensagens/templates.
-- ============================================================================

SET search_path = crm_multi, public;

CREATE TABLE IF NOT EXISTS crm_multi.wizard_events (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id   text NOT NULL,
    user_id      uuid REFERENCES crm_multi.users(id) ON DELETE SET NULL,
    form_id      text NOT NULL,
    event        text NOT NULL,
    step_id      text,
    step_index   integer,
    fields       jsonb NOT NULL DEFAULT '[]'::jsonb,
    duration_ms  integer,
    reason       text,
    resumed      boolean NOT NULL DEFAULT false,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wizard_events_form_event_created
    ON crm_multi.wizard_events (form_id, event, created_at);

CREATE INDEX IF NOT EXISTS idx_wizard_events_session
    ON crm_multi.wizard_events (session_id);
