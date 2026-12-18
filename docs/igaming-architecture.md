# Plataforma de Engajamento e Retenção para iGaming — Arquitetura

Implementação da especificação “Plataforma de Engajamento e Retenção para iGaming”
(módulos 1–6) **adaptada à stack existente do CRM Multi** (Next.js App Router +
Route Handlers + Zod + Drizzle/PostgreSQL, schema `crm_multi`), no mesmo espírito
da CX Suite (migration `0010`): reaproveita tenant, auth, campanhas/provedores e
segmentos em vez de criar um sistema paralelo.

## C4 — Contexto

```
Operador iGaming (admin/operator/viewer no painel)
        │  HTTPS (sessão)                 ┌─────────────────────────────┐
        ├────────────────────────────────▶│ CRM Multi (Next.js)        │
Plataforma de jogos / wallet (externo)    │  /igaming (painel)          │
        │  POST /api/v1/igaming/events    │  /api/v1/igaming/* (REST)   │
        ├────────────────────────────────▶│  ingestão idempotente       │
Provedores de canal (Meta/Brevo/Twilio/   └───────┬─────────────────────┘
  Resend/SES/SMTP/Telegram)                       │ SQL
        ▲ sendCampaignMessage (existente)         ▼
        └──────────────────────────────  PostgreSQL schema crm_multi (ig_*)
Provedor de jackpot (webhook/API do jogo) ──▶ mesmos endpoints de ingest/jackpot
```

## C4 — Containers / componentes (monólito modular)

| Container | Componente | Arquivos |
|---|---|---|
| App Next.js | Domínio puro (condições, RNG, χ², IA, wagering, delay/quiet hours) | `src/lib/igaming/domain.ts` |
| App Next.js | Contratos Zod (todas as escritas validadas no servidor) | `src/lib/igaming/validators.ts` |
| App Next.js | Core: jogadores, contexto/agregados, ledger, bônus, jackpots, mensagens | `src/lib/igaming/core.ts` |
| App Next.js | Engagement: ações, segmentos, jornadas (DAG), regras, missões, torneios, medalhas, loja, minijogos, dispatch agendado | `src/lib/igaming/engagement.ts` |
| App Next.js | IA: modelos versionados, scoring explicável, AUC, drift | `src/lib/igaming/ai.ts` |
| App Next.js | Orquestrador de eventos + analytics/export | `src/lib/igaming/service.ts` |
| App Next.js | Contexto HTTP (auth/sessão + tenant), serializers | `src/lib/igaming/http.ts`, `serializers.ts` |
| App Next.js | REST `/api/v1/igaming/**` (65 paths no OpenAPI) + SSE de ranking | `src/app/api/v1/igaming/**` |
| App Next.js | Painel `/igaming` | `src/app/igaming/page.tsx`, `src/lib/igaming/queries.ts` |
| PostgreSQL | 32 tabelas `ig_*` (migration `0011`, espelho Drizzle em `src/db/schema.ts`) | `db/migrations/0011_igaming_engagement.sql` |
| Provedores (existentes) | Envio real e-mail/SMS/WhatsApp/Telegram; demais canais simulados | `src/lib/campaign-providers.ts` |

**Decisões (ADRs resumidas)**

1. **Monólito modular, não microsserviços/Kafka.** O event bus vira *event store*
   no Postgres (`ig_events`, único por `company_id+event_id`) com despacho
   síncrono dentro do ingest. O contrato externo é o mesmo (`POST /events`
   com `event_id` idempotente); atrasos/expirações/agendamentos rodam no
   `POST /igaming/dispatch` (cron externo, mesmo padrão das campanhas).
   Trade-off: throughput de ingestão é o do Postgres/processo único — os
   “5.000 ev/s por tenant” e latências p95 da spec dependem de infra de carga
   dedicada e **não** são alegados aqui.
2. **Tenant = `companies.id`; jogador = `leads` + `ig_players`.** Menos
   duplicação de PII; `ig_players.lead_id` liga o perfil de jogo ao contato.
3. **Ledger imutável é a fonte da verdade** (`ig_ledger_entries`, único por
   `company_id+idempotency_key`); `ig_players.points` é cache atualizado na
   mesma transação, com lock de linha (`FOR UPDATE` via `.for("update")`).
4. **Condições são árvores JSON validadas, nunca `eval`** — o mesmo DSL de
   segmentos serve para regras, nós de jornada e elegibilidade de minijogo,
   com operadores `=, !=, >, <, >=, <=, in, between, contains, matches_regex,
   exists, not_exists` e agregados pré-computados no contexto do jogador
   (`bets_7d_sum`, `ggr_30d`, …).
5. **Dinheiro em `numeric(18,4)`** (lido como string do Drizzle); arredonda
   em 4 casas no serviço. Pontos/bônus/jackpot nunca ficam negativos por
   aplicação de ledger (exceto estorno sinalizado `allowNegative`).
6. **IA de referência determinística e explicável** (pesos em `domain.ts`,
   versões em `ig_ai_models`): churn logístico, LTV, anomalia e next-best-action
   guardam `features` + `explanations` por predição. AUC/drift são calculados
   de verdade (`/ai/evaluate`, `/ai/drift`), mas o “AUC ≥ 0,75” só pode ser
   afirmado com o dataset rotulado do operador — o endpoint registra o
   resultado, não inventa.
7. **Tempo real onde importa:** leaderboard por REST + **SSE** com polling de
   1s (`/tournaments/{id}/stream`, emite só em mudança). Sem WebSocket
   (Route Handlers serverless não o sustentam de forma confiável).

## Mapeamento spec → implementação

| Módulo da spec | Onde está | Status |
|---|---|---|
| Transversal (multi-tenant, auth/RBAC, idempotência, auditoria) | `company_id` em tudo; `igContext` (API Key **ou** sessão; `viewer` lê, `operator/admin` escrevem); `Idempotency-Key` aceito; `ig_audit_log` em toda mutação | ✅ |
| 1.1 Journey Builder (DAG, gatilhos, A/B+holdout, delay, wait-for-event, freq cap, quiet hours, versionamento/rollback, simulate) | `ig_journeys`/`ig_journey_versions`/`ig_journey_runs` (índice único de run ativa por jogador)/`ig_journey_event_log`; motor em `engagement.ts` (`runJourneyEngine`); rotas `journeys/**` | ✅ (editor visual de arrastar: reusável o canvas de flows do chat; aqui o DAG é JSON — ver Limitações) |
| 1.2 Automation Rules (acumuladores com janela/step, prioridade, rate limit, else_actions) | `ig_automation_rules`/`ig_rule_executions` (único regra+evento)/`ig_accumulators`; `processAutomationRules` | ✅ |
| 1.3 Segmentação (estático/dinâmico, DSL, preview, export mascarado) | `ig_segments`; `evaluateSegmentMembers`; `GET .../export.csv` (PII mascarada fora de admin/sessão) | ✅ (avaliação em memória por jogador — OK p/ demo; volumes de 1M exigem push-down SQL) |
| 1.4 Canais (8 canais, plugável, cascata, opt-in rígido, quiet hours, freq cap, templates versionados, webhook de status) | `ig_templates`/`ig_messages`; `sendPlayerMessage` em `core.ts` reusando `campaign-providers.ts`; `POST /messages/webhook` | ✅ email/sms/whatsapp/telegram reais ou simulados conforme provedor; push/popup/viber/ivr simulados |
| 2.1 Missões e níveis (diária/semanal/sazonal/lifetime, cadeias, auto/manual, XP) | `ig_missions`/`ig_player_missions`/`ig_levels`; `progressMissions`, `claimPlayerMission`, `applyXp` | ✅ |
| 2.2 Torneios e rankings (métricas, opt-in/segmento, leaderboard, premiação, anti-replay) | `ig_tournaments`/`ig_tournament_entries`; `progressTournaments`, `tournamentLeaderboard`, `finishTournament`, SSE | ✅ (anti-colusão avançado fora de escopo; idempotência por evento cobre replay) |
| 2.3 Medalhas e loja (estoque, limite por jogador, resgate atômico, ledger) | `ig_medals`/`ig_player_medals`/`ig_store_items`/`ig_redemptions`; `redeemItem` (transação + débito travado) | ✅ (fulfillment físico = status manual via PATCH) |
| 2.4 Minijogos F2P (pesos, RNG semeado auditável, limites no servidor) | `ig_minigames`/`ig_minigame_plays` (seed gravada); `playMinigame` + `seededRng`; `GET .../stats` com χ² | ✅ |
| 3 Bonus Engine (tipos, wagering c/ contribuição por jogo, orçamento/cap diário, ciclo de vida, personalização) | `ig_bonus_templates` (orçamento travado na concessão)/`ig_bonuses`; `grantBonus`, `applyBetToBonuses`, `expireBonus`; `dynamicBonusAmount` usa LTV/churn | ✅ |
| 4 Jackpots (progressivo/fixo/network/local, contribuição %, gatilho, tiers/obfuscação, reconciliação) | `ig_jackpots`/`ig_jackpot_contributions` (único por bet)/`ig_jackpot_wins`; `contributeJackpot`, `payJackpot`, gatilho determinístico (`deterministicRoll(bet_id)`) | ✅ (network multi-operador = mesmo pool por tenant com flag de tipo; liquidação entre operadores é externa) |
| 5 IA (churn, LTV, next-best, anomalia, explainability, governança) | `ig_ai_models`/`ig_player_scores`; `scorePlayer` (online), `scoreBatch` (batch), `evaluateModel` (AUC), `driftReport`; scores viram atributos de segmento/jornada (`churn_risk`, `ltv`, `next_best_action`) e o evento `churn.risk.detected` pode ser emitido via ação `emit_event` | ✅ referência explicável; treino de ML sobre dataset real é trabalho do operador (params versionados permitem plugar) |
| 6 Reporting (dashboards, DAU/MAU, GGR, bônus, export, alertas) | `GET /analytics/overview`, `/analytics/campaigns`; export CSV de segmento; tela `/igaming` | ✅ escopo referência (sem construtor visual de relatórios; alertas reusam `cx_alert_rules`) |

## Eventos (catálogo)

Tipos aceitos em `POST /igaming/events` (qualquer string é gravada; o despacho
conhece): `player.registered`, `deposit.completed`, `bet.placed`, `bet.settled`,
`withdrawal.requested`, `session.started`, `session.ended`, `bonus.claimed`,
`level.up` (também gerado internamente), `mission.completed` (interno via claim),
mais qualquer tipo customizado para regras/jornadas (`event_type: "*"` ou exato).
Payloads usuais: `amount`/`stake`, `payout`, `multiplier`, `points`, `game_id`,
`bet_id`, `session_id`, `xp`. O `event_id` do produtor é a chave de idempotência.

Ações executáveis por regras/jornadas (`actions[]`): `grant_points`,
`grant_bonus`, `send_message`, `add_tag`, `set_attribute`, `start_journey`,
`emit_event` — todas com efeitos registrados e idempotência por
`fonte+evento/run+nó+índice`.

## Modelo de dados (resumo)

32 tabelas `ig_*`: jogadores (`ig_players`), event store (`ig_events`), `ig_ledger_entries`,
`ig_audit_log`; jornadas (`ig_journeys`, `ig_journey_versions`, `ig_journey_runs`,
`ig_journey_event_log`); regras (`ig_automation_rules`, `ig_rule_executions`,
`ig_accumulators`); segmentos/templates/mensagens (`ig_segments`, `ig_templates`,
`ig_messages`); gamificação (`ig_missions`, `ig_player_missions`, `ig_levels`,
`ig_tournaments`, `ig_tournament_entries`, `ig_medals`, `ig_player_medals`,
`ig_store_items`, `ig_redemptions`, `ig_minigames`, `ig_minigame_plays`); bônus
(`ig_bonus_templates`, `ig_bonuses`); jackpots (`ig_jackpots`,
`ig_jackpot_contributions`, `ig_jackpot_wins`); IA (`ig_ai_models`,
`ig_player_scores`). Detalhe nas constraints da migration `0011`.

## Critérios de aceite — status honesto

✅ **Cobertos por teste/smoke:** ingestão e grant idempotentes; nenhuma run ativa
duplicada da mesma jornada; fallback em cascata e bloqueio sem opt-in
(`skipped_optout`); quiet hours e cap por canal; acumulador por milestone;
missão expirada não reivindicável; resgate sem saldo negativo (transação);
wagering com contribuição por jogo e conclusão; orçamento de bônus nunca
excedido; contribuição/pagamento de jackpot idempotentes por `bet_id`;
distribuição de minijogo aderente aos pesos (χ² nos testes de domínio);
scoring com explicações e AUC calculado; analytics atualizados no ato.

⚠️ **Limitações/adaptações (não alegar como atendido):** sem Kafka/Redis/
WebSocket (event store Postgres + dispatch por cron + SSE); latência/throughput
p95 da spec (2s/5k ev/s/200ms) não medidos — dependem do ambiente; segmentos
avaliados em memória (não escala a 1M sem push-down); editor visual de jornada
é JSON (o canvas React de flows já existe no chat e pode ser reusado numa
tela futura); canais push/viber/ivr/popup simulados sem provedor; IA é modelo
de referência explicável, não um modelo treinado (AUC-alvo só com rótulos do
operador); sem certificação RNG externa (seed auditável no banco); KYC/AML,
motor de jogos e gateway de pagamento ficam fora, como manda a spec.

## Runbooks (resumo)

- **Deploy:** `npm run db:migrate` (aplica `0011`) → `npm run build` →
  `npm start`. Seed demo: `npm run db:seed-igaming`.
- **Cron (a cada minuto):** `POST /api/v1/igaming/dispatch {limit}` — processa
  runs vencidas, expira bônus/missões e dispara jornadas agendadas.
- **Incidente de bônus:** orçamento é transacional (nada acima do teto passa);
  para conter, desative o template (`is_active=false` via PATCH de regra/
  template futuro) ou cancele o bônus (`POST /bonuses/{id}/cancel`, estorna ledger).
- **Rollback de modelo/jornada:** jornada = `POST /journeys/{id}/rollback {version}`
  (cria nova versão); IA = criar versão ativa anterior em `POST /ai/models`
  (a anterior ativa é arquivada automaticamente).
- **Verificação:** `npm run smoke:igaming` (36 checks HTTP) + `npm test`.

## Matriz de rastreabilidade (resumo)

Requisito → componente → evidência: ver testes em
`src/lib/igaming/__tests__/domain.test.ts` (condições, RNG/χ², wagering, IA/AUC)
e `scripts/smoke-igaming.mjs` (fluxos completos por módulo, linhas numeradas
1–19). Schemas de entrada: `src/lib/igaming/validators.ts`. OpenAPI:
`GET /api/v1/igaming/openapi`.

---

## spec v2 — Automação de CRM & Gamificação (migration 0017)

A segunda especificação ("Plataforma de Automação de CRM & Gamificação
(iGaming)") foi implementada como **camada sobre o módulo acima**, não como
sistema paralelo: event bus, jornadas DAG, canais, gamificação, bonus engine
e IA já existiam (0011); a 0017 acrescenta o que faltava.

### Decisões (ADRs da camada)

1. **Contrato da spec na mesma porta de ingestão.** `POST /igaming/events`
   passou a aceitar os dois formatos: o interno (`type`, `player_id` uuid,
   `payload`, `occurred_at`) e o da spec (§4.1: `event_name`, `player_id` do
   operador, `timestamp`, `properties`). `normalizeEventInput` (validators)
   classifica `player_id` não-UUID como `external_player_id` (resolve ou cria
   o jogador) e mapeia nomes snake_case comuns
   (`user_registered`→`player.registered`, `deposit_completed`→
   `deposit.completed`, …). Event store Postgres + despacho síncrono seguem
   no lugar do Kafka (ADR 1 acima) — idempotência por `event_id` cobre replay.
2. **`wait_for_event` com timeout de verdade.** A run estaciona **no próprio
   nó de espera** (`currentNodeId` = nó wait); a retomada ocorre por
   `context.__resume_event` (evento chegou — ramo `next`) ou
   `context.__timeout` (dispatch viu `nextRunAt` vencer — ramo `next_timeout`,
   caindo em `next` se ausente). Runs antigas (nó já avançado) continuam
   funcionando: a marca é ignorada sem efeito colateral.
3. **Caixa de Entrada é persistente e unifica popup/inbox.** Canais onsite
   (`popup`, `inbox`) gravam em `ig_inbox_messages` (listar/lê/badge/
   excluir) e são entregues ao front por **SSE** (`GET /players/:id/stream`,
   polling 1s — mesma decisão do SSE de torneios; Route Handlers serverless
   não sustentam WebSocket). Canais onsite não exigem opt-in de marketing
   (apenas opt-out explícito/supressão/autoexclusão); externos mantêm o
   opt-in rígido.
4. **Tracking de e-mail com message_id pré-gerado.** O id da mensagem é
   gerado antes do envio (insert com id explícito), permitindo
   `trackEmailBody` (pixel 1×1 + link wrapping `?to=`) sem segunda query.
   Pixels/cliques batem em rotas **públicas** de `/track/:messageId/*`
   (clients de e-mail não autenticam; o token é o UUID da mensagem) e
   gravam em `ig_message_events` com dedup de 5min.
5. **Conversão atribuída, não estimada.** No ingest de `deposit.completed`,
   `attributeDepositToMessages` atribui o depósito (janela 24h) à mensagem
   mais engajada do jogador (clicked > opened > enviada) via evento
   `converted` — base do `attributed_revenue_30d` e das métricas A/B.
6. **A/B com decisão automática.** `journeyAbResults` agrega runs/mensagens/
   conversões por variante; `pickAbWinner` (domínio puro) escolhe a maior
   métrica com amostra mínima e teste z vs. holdout; `ab-decide` grava
   `settings.percent_b = 100|0` + `winner_variant` — o split determinístico
   existente passa a enviar 100% para a vencedora nas próximas entradas
   (holdout preservado).
7. **RFM por job, não por query.** `POST /rfm/run` (cron diário) calcula
   R/F/M 1–5 com limiares fixos documentados (`automation.ts`, testável) e
   grava `rfm_score`/`rfm_cluster` no jogador; segmentos/regras/jornadas
   referenciam `rfm_score`/`rfm_cluster` como atributos de contexto.
8. **Push real sem SDK.** `src/lib/igaming/push.ts` assina JWT com
   `node:crypto` (RS256 p/ service account FCM, ES256 ieee-p1363 p/ .p8 da
   APNs) e usa fetch nativo (FCM HTTP v1, APNs HTTP/2). Sem credencial →
   simulado, como os demais canais. Token: `attributes.push_token` ou
   `attributes.push_tokens={fcm,apns}`.
9. **LGPD: anonimização, não deleção.** `POST /players/:id/forget` troca o
   external id por pseudônimo estável `anon:<hash>`, limpa PII do lead e do
   jogador, apaga a inbox e ativa autoexclusão permanente. Ledger/event
   store são preservados (integridade financeira/auditoria) e não contêm
   PII de contato — **limitação assumida** (apagar agregados financeiros
   violaria outra obrigação legal).
10. **Jogo responsável acima de tudo.** `self_excluded` é a **primeira**
    verificação de `sendPlayerMessage`, em qualquer canal e categoria
    (inclusive transacionais), imediatamente antes do despacho — filas
    antigas nunca contornam o bloqueio (`skipped_self_excluded` auditado).

### Novas tabelas (0017)

`ig_inbox_messages` (inbox do jogador: leitura/dispensa/expiração),
`ig_message_events` (interações + conversões — funil e atribuição),
`ig_segment_imports` (job CSV com staging em chunks retomáveis) e colunas
`self_excluded/rfm_score/rfm_cluster/anonymized_at` em `ig_players`.

### Superfície para agentes de IA (spec 2.6)

`GET /igaming/agent/tools` publica o manifesto (estilo MCP) e
`POST /igaming/agent/invoke` executa: `campaign_metrics`, `player_summary`,
`draft_template` e `suggest_segments` — todos determinísticos e dentro do
tenant/auth existentes. Um servidor MCP (o `mcp-server` do workspace) pode
encapsular essas duas rotas como tools sem lógica própria.

### Critérios de aceite da camada — status honesto

✅ Cobertos por testes de domínio (`src/lib/igaming/__tests__/automation.test.ts`,
19 testes: RFM/limiares/clusters, timeout/cool-down, blueprints válidos,
métricas A/B + teste z + decisão, parser CSV, tracking idempotente) e pelo
smoke (blocos 20–30: contrato spec, RFM, blueprints, timeout+cool-down,
inbox, interação/tracking/atribuição, autoexclusão, import CSV, LGPD,
agentes, A/B).
⚠️ Limitações: sem Kafka/Redis/WebSocket (event store + cron + SSE);
p95 <2s e milhares de ev/s não medidos (dependem de infra de carga);
push FCM/APNs só com credencial configurada; RFM com limiares fixos de
referência (quintis por dados do operador = evolução); import CSV limitada
a 50k linhas/job; `suggest_segments`/`draft_template` são determinísticos
(LLM real pode plugar por trás do mesmo contrato); anonimização LGPD não
apaga ledger/event store (decisão 9).
