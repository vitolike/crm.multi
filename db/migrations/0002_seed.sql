-- ============================================================================
-- Seed inicial: nichos (foco iGaming), empresa demo e leads de demonstracao.
-- Idempotente (ON CONFLICT / WHERE NOT EXISTS). Remova os leads demo em
-- producao direta, se preferir comecar do zero.
-- ============================================================================

SET search_path = crm_multi, public;

-- ---------------------------------------------------------------- nichos ---
INSERT INTO crm_multi.niches (slug, name, description, color, stages, custom_fields)
VALUES
(
  'igaming', 'iGaming', 'Cassino online / operadores iGaming: aquisicao de players, afiliados, primeiro deposito e VIP.',
  '#7c3aed',
  '[
    {"key":"novo","label":"Novo","color":"#2563eb"},
    {"key":"cadastro","label":"Cadastro incompleto","color":"#0891b2"},
    {"key":"kyc_pendente","label":"KYC pendente","color":"#d97706"},
    {"key":"qualificado","label":"Qualificado","color":"#059669"},
    {"key":"primeiro_deposito","label":"Primeiro deposito","color":"#16a34a"},
    {"key":"ativo","label":"Ativo","color":"#15803d"},
    {"key":"risco","label":"Risco / churn","color":"#ea580c"},
    {"key":"perdido","label":"Perdido","color":"#dc2626"}
  ]'::jsonb,
  '[
    {"key":"player_id","label":"Player ID","type":"text"},
    {"key":"afiliado","label":"Afiliado","type":"text"},
    {"key":"primeiro_deposito","label":"Primeiro deposito realizado","type":"boolean"},
    {"key":"vip_tier","label":"VIP","type":"select","options":["bronze","silver","gold","platinum","diamond"]},
    {"key":"utm_source","label":"UTM Source","type":"text"},
    {"key":"utm_medium","label":"UTM Medium","type":"text"},
    {"key":"utm_campaign","label":"UTM Campaign","type":"text"}
  ]'::jsonb
),
(
  'apostas-esportivas', 'Apostas Esportivas', 'Sportsbooks: apostadores, ligas e mercados favoritos.',
  '#059669',
  '[
    {"key":"novo","label":"Novo","color":"#2563eb"},
    {"key":"contato","label":"Em contato","color":"#d97706"},
    {"key":"qualificado","label":"Qualificado","color":"#059669"},
    {"key":"primeiro_deposito","label":"Primeiro deposito","color":"#16a34a"},
    {"key":"ativo","label":"Ativo","color":"#15803d"},
    {"key":"perdido","label":"Perdido","color":"#dc2626"}
  ]'::jsonb,
  '[
    {"key":"player_id","label":"Player ID","type":"text"},
    {"key":"afiliado","label":"Afiliado","type":"text"},
    {"key":"favorite_league","label":"Liga favorita","type":"text"},
    {"key":"primeiro_deposito","label":"Primeiro deposito realizado","type":"boolean"}
  ]'::jsonb
),
(
  'financas', 'Financas', 'Produtos financeiros e servicos (ex.: emprestimos, consorcios, investimentos).',
  '#0369a1',
  '[
    {"key":"novo","label":"Novo","color":"#2563eb"},
    {"key":"contato","label":"Em contato","color":"#d97706"},
    {"key":"qualificado","label":"Qualificado","color":"#059669"},
    {"key":"proposta","label":"Proposta","color":"#7c3aed"},
    {"key":"ganho","label":"Ganho","color":"#16a34a"},
    {"key":"perdido","label":"Perdido","color":"#dc2626"}
  ]'::jsonb,
  '[
    {"key":"product","label":"Produto de interesse","type":"text"},
    {"key":"monthly_income","label":"Renda mensal (R$)","type":"number"}
  ]'::jsonb
),
(
  'saude', 'Saude', 'Clinicas, planos e servicos de saude.',
  '#db2777',
  '[
    {"key":"novo","label":"Novo","color":"#2563eb"},
    {"key":"contato","label":"Em contato","color":"#d97706"},
    {"key":"agendado","label":"Agendado","color":"#7c3aed"},
    {"key":"atendido","label":"Atendido","color":"#16a34a"},
    {"key":"perdido","label":"Perdido","color":"#dc2626"}
  ]'::jsonb,
  '[
    {"key":"specialty","label":"Especialidade","type":"text"},
    {"key":"health_plan","label":"Convenio","type":"text"}
  ]'::jsonb
)
ON CONFLICT (slug) DO NOTHING;

-- --------------------------------------------------------------- empresa ---
INSERT INTO crm_multi.companies (slug, name, legal_name, domain, status)
VALUES ('startz-demo', 'Startz (demo)', 'Startz Operacao Demo LTDA', 'startz.example', 'active')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO crm_multi.company_niches (company_id, niche_id)
SELECT c.id, n.id
FROM crm_multi.companies c, crm_multi.niches n
WHERE c.slug = 'startz-demo'
ON CONFLICT (company_id, niche_id) DO NOTHING;

-- ---------------------------------------------------------- leads demo -----
INSERT INTO crm_multi.leads (company_id, niche_id, name, cpf, email, phone, status, source, score, metadata)
SELECT c.id, n.id, v.name, v.cpf, v.email, v.phone, v.status, v.source, v.score, v.metadata
FROM crm_multi.companies c
JOIN crm_multi.niches n ON n.slug = 'igaming'
CROSS JOIN (VALUES
  ('Ana Beatriz Souza',    '11111111111', 'ana.souza@example.com',    '+5511999990001', 'primeiro_deposito', 'api', 82,
   '{"player_id":"P-1001","afiliado":"AFF-STARTZ","primeiro_deposito":true,"vip_tier":"silver","utm_source":"google","utm_medium":"cpc","utm_campaign":"cassino-sp"}'::jsonb),
  ('Carlos Eduardo Lima',  '22222222222', 'carlos.lima@example.com',  '+5511999990002', 'kyc_pendente',      'api', 64,
   '{"player_id":"P-1002","afiliado":"AFF-STARTZ","primeiro_deposito":false,"vip_tier":"bronze"}'::jsonb),
  ('Mariana Costa Ribeiro','33333333333', 'mariana.ribeiro@example.com','+5511999990003', 'novo',              'manual', 31,
   '{"player_id":"P-1003","primeiro_deposito":false}'::jsonb)
) AS v(name, cpf, email, phone, status, source, score, metadata)
WHERE c.slug = 'startz-demo'
  AND NOT EXISTS (
    SELECT 1 FROM crm_multi.leads l
    WHERE l.company_id = c.id AND (l.cpf = v.cpf OR lower(l.email) = lower(v.email))
  );
