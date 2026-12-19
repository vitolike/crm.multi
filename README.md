# CRM Multi — Multi-Nicho & Multi-Empresa

CRM inspirado na navegação/organização do **Salesforce** e na flexibilidade modular do **Twenty**, com foco inicial em **iGaming**.

- **Frontend:** Next.js (App Router) + TypeScript + Tailwind CSS v4 + **HeroUI v3**, pronto para Vercel.
- **Backend/API:** Route Handlers Next.js — REST em `/api/v1/*` com API Key (Bearer/`X-API-Key`), validação **Zod** e respostas padronizadas.
- **Banco:** PostgreSQL existente, em **schema isolado `crm_multi`** (não toca em outros sistemas). ORM **Drizzle** + SQL idempotente como migration canônica.
- **Local:** Docker na **porta 80** (`docker-compose.yml`).

## Estrutura

```
crm-multi/
├── db/migrations/
│   ├── 0001_init_crm_multi.sql   # schema crm_multi + tabelas/índices/trigger
│   │   ├── 0002_seed.sql             # nichos (iGaming...), empresa demo, leads demo
│   │   ├── 0003_users.sql            # usuários/login do painel
│   │   └── 0004_campaigns.sql       # campanhas + fila de entregas multicanal
├── scripts/migrate.mjs           # npm run db:migrate
├── src/
│   ├── app/
│   │   ├── dashboard/            # estatísticas e leads recentes
│   │   ├── leads/                # tabela+ filtros, novo, detalhe (timeline)
│   │   ├── pipeline/             # kanban drag & drop por etapa
│   │   ├── campaigns/            # campanhas multicanal (lista, nova, detalhe/entregas, editar)
│   │   ├── niches/ companies/    # CRUDs (funil/campos por nicho; empresa↔nichos)
│   │   ├── integrations/         # docs da API com curls
│   │   ├── actions.ts            # Server Actions da UI
│   │   └── api/v1/               # REST pública (niches, companies, leads, batch, health)
│   ├── components/               # sidebar, topbar (seletor empresa/nicho), forms, pipeline
│   ├── db/                       # schema.ts (Drizzle, pgSchema crm_multi) + client.ts
│   └── lib/                      # services (deduplicação/upsert), auth, validators, api-response
├── Dockerfile                    # build standalone Node 24
└── docker-compose.yml            # app na porta 80 + PostgreSQL local (opcional)
```

## Modelo de dados (`crm_multi`)

| Tabela | Papel |
|---|---|
| `niches` | Nicho + `stages` (funil JSONB) + `custom_fields` (definições JSONB) |
| `companies` | Empresa/operação (tenant comercial) |
| `company_niches` | Vínculo empresa ↔ nicho (N:N) |
| `leads` | `nome, documento, cpf, email, telefone, empresa_id, nicho_id, status/etapa, origem, score, metadata JSONB` |
| `lead_activities` | Timeline do lead (criação, mudanças de etapa, upserts…) |
| `api_keys` | Chaves de integração (hash SHA-256, escopo por empresa opcional) |
| `campaigns` | Campanha multicanal: `channels`/`templates`/`audience` (JSONB), status, agendamento |
| `campaign_deliveries` | Fila de envios (1 por lead×canal): conteúdo renderizado, status, provedor, erro, tentativas |
| `lead_fields` (**0006**) | Schema dinâmico de campos do lead por nicho (+ empresa opcional): `key,label,type,required,unique,default_value,options,validation_rules,order,is_active,is_system,show_in_list,filterable`. Valores ficam em `leads.metadata` |
| `lead_field_audit` (**0006**) | Histórico de mudanças de schema (criou/editou/desativou/reordenou/tipo) com before/after |
| `lead_imports` (**0006**) | Jobs de importação: linhas mapeadas, progresso por chunk, contagens, erros, hash do arquivo, ator |
| `lead_exports` (**0006**) | Auditoria + arquivo de exportação (conteúdo, expiração 24h, filtros/colunas usados) |
| `lead_webhook_mappings` / `lead_webhook_deliveries` (**0006**) | Mapeamento JSON path → campo por provedor/empresa/nicho (segredo em hash) e DLQ de entregas |

**Campanhas:** `channels` ⊂ `whatsapp|email|sms|telegram`, com `templates` por canal (variáveis `{{nome}}`, `{{primeiro_nome}}`, `{{empresa}}`, `{{nicho}}`, `{{status}}`, `{{score}}` e chaves do `metadata` do lead, ex.: `{{player_id}}`) e `audience` sobre leads (empresa/nicho/etapa/origem/busca/`min_score`/`lead_ids`). Ao enviar, cada lead×canal vira uma entrega com o texto já renderizado; sem contato para o canal ou com opt-out (`metadata.optout*`) ela nasce `skipped`. O processamento em lotes é retomável (pausar/retomar/retry) e o agendamento dispara via `POST /api/v1/campaigns/dispatch` (cron externo). Sem credencial do canal no ambiente, a entrega fica `simulated` (nunca marcada como enviada de verdade).

**Deduplicação:** índices únicos parciais por `(empresa, cpf)`, `(empresa, email lower)` e `(empresa, documento)`. O `POST /api/v1/leads` faz **upsert** usando essas chaves (cria ou atualiza; o `metadata` é mesclado). A etapa (`status`) é validada contra o funil do nicho.

## Quickstart local

### Opção A — Docker (porta 80)

```bash
cp .env.example .env        # ajuste DATABASE_URL e CRM_API_KEYS
npm run db:migrate          # cria o schema crm_multi no PostgreSQL alvo
docker compose up -d --build
# http://localhost/
```

O compose sobe a app em `80:3000` e um PostgreSQL local em `5433`. Se `DATABASE_URL` no `.env` apontar para o PostgreSQL existente (remoto), a app usa ele (o `db` local fica disponível para testes).

### Opção B — Dev local

```bash
cp .env.example .env.local
npm install
npm run db:migrate
npm run dev                 # http://localhost:3000
```

### Opção C — Vercel

1. Importe o repo na Vercel (framework Next.js; o build usa `output: standalone` sem problemas).
2. Configure as variáveis `DATABASE_URL` (PostgreSQL existente) e `CRM_API_KEYS`.
3. Rode `npm run db:migrate` uma vez (local ou CI) apontando para o mesmo banco.

> Geração de chave: `openssl rand -hex 32`

#### Rodando tudo na Vercel (checklist de compatibilidade)

O projeto foi desenhado para os limites das serverless functions da Vercel
(Fluid compute, padrão desde 2025: **300s por invocação em todos os planos**,
corpo de request **4,5 MB**, filesystem **somente leitura**):

- **Rotas longas** (`maxDuration = 300` explícito): streams SSE
  (`/igaming/players/:id/stream`, `/igaming/tournaments/:id/stream`),
  `/igaming/rfm/run`, `/igaming/dispatch`, dispatches de importação
  (`/api/imports/:id/dispatch`, `/igaming/segments/imports/:id/dispatch`),
  `/lists/top-active` e analytics. Se o projeto estiver com Fluid **desligado**
  (legado: 10s no Hobby), ligue-o no painel da Vercel — senão essas rotas
  excedem o teto antigo.
- **SSE**: a conexão cai no teto de duração; o cliente (`EventSource`)
  reconecta sozinho e o polling de 1s no Postgres emite só novidades.
- **Jobs em chunks** (nada roda a base inteira numa invocação): import de
  leads (chunks de ~1,4 MB no envio + processamento de 500 linhas por chamada),
  import de segmentos (idem) e **RFM** (`/rfm/run` processa `limit` jogadores
  por chamada e devolve `next_offset`/`done` — o cron repete até terminar).
- **Cron**: externo (cron-job.org, GitHub Actions…) chamando
  `POST /igaming/dispatch` e, diariamente, `/igaming/rfm/run` em loop até
  `done: true`. Com Vercel Cron (planos que permitem frequência alta), aponte
  para as mesmas rotas com `Authorization: Bearer <CRON_SECRET>` — use uma
  chave de `CRM_API_KEYS` como `CRON_SECRET`.
- **Uploads**: corpo limitado a 4,5 MB → wizard de import envia em chunks;
  imagens do editor de e-mail exigem storage **S3/R2**
  (`EMAIL_STORAGE_S3_*`), pois o filesystem é somente leitura; upload de
  segmentos aceita até 4 MB na Vercel.
- **Banco**: o PostgreSQL precisa aceitar conexões das functions da Vercel
  (sem allowlist restrita de IP); `prepare: false` já está setado para
  compatibilidade com poolers.
- **Push/FCM/APNs, short links, tracking**: rotas stateless; short links e
  tracking usam `APP_URL`/`SHORT_LINK_BASE_URL` apontando ao domínio da
  Vercel para as URLs públicas ficarem corretas.

## API de integração

Autenticação: `Authorization: Bearer <CRM_API_KEY>` ou `X-API-Key: <chave>`. Chaves vêm de `CRM_API_KEYS` e/ou de `crm_multi.api_keys`. Com `INTEGRATION_COMPANY_ID` definido (ou chave de banco restrita), a integração só enxerga aquela empresa.

Respostas: sucesso `{ success: true, data }`; paginação `{ ..., pagination: { page, limit, total, pages } }`; erro `{ success: false, error: { code, message, details } }` (400 JSON inválido · 401 sem chave · 403 escopo · 404 não encontrado · 409 conflito/duplicado · 422 payload/etapa inválida).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/v1/health` | Saúde da API + banco (público) |
| GET/POST | `/api/v1/niches` | Lista / cria nichos |
| GET/PATCH/DELETE | `/api/v1/niches/:id` | Nicho por UUID **ou slug** |
| GET/POST | `/api/v1/companies` | Lista (com `niche_ids`) / cria empresas |
| GET/PATCH/DELETE | `/api/v1/companies/:id` | Empresa por UUID ou slug |
| GET | `/api/v1/leads?q=&company_id=&niche_id=&status=&source=&page=&limit=` | Lista/filtra |
| POST | `/api/v1/leads` | **Upsert** por CPF/e-mail/documento (201 criado · 200 atualizado, `data.action`) |
| POST | `/api/v1/leads/batch` | Lote até 500 leads |
| GET/PATCH/DELETE | `/api/v1/leads/:id` | Detalhe / atualiza / remove |
| GET/POST | `/api/v1/campaigns?q=&company_id=&niche_id=&status=&channel=&page=&limit=` | Lista (com stats) / cria campanha multicanal |
| GET/PATCH/DELETE | `/api/v1/campaigns/:id` | Detalhe+stats / edita rascunho-agendada / remove |
| POST | `/api/v1/campaigns/:id/send` `{limit}` | Enfileira e envia lote (retomável até `remaining=0`) |
| POST | `/api/v1/campaigns/:id/{pause,resume,cancel,retry}` | Pausa / retoma / cancela / reenvia falhas |
| POST | `/api/v1/campaigns/:id/schedule` `{scheduled_at}` | Agenda campanha |
| GET | `/api/v1/campaigns/:id/deliveries?channel=&status=&page=&limit=` | Entregas (fila/status/provedor/erro) |
| POST | `/api/v1/campaigns/dispatch` `{limit}` | Cron: agendadas vencidas + lotes `sending` pendentes |

### Exemplo iGaming (curl)

```bash
curl -X POST http://localhost/api/v1/leads \
  -H "Authorization: Bearer $CRM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "company_id": "<empresa-uuid>",
    "niche_id": "<nicho-igaming-uuid>",
    "name": "Ana Beatriz Souza",
    "cpf": "52998224725",
    "email": "ana.souza@example.com",
    "phone": "+5511999990001",
    "status": "primeiro_deposito",
    "source": "api:plataforma-igaming",
    "score": 82,
    "metadata": {
      "player_id": "P-1001",
      "afiliado": "AFF-STARTZ",
      "primeiro_deposito": true,
      "vip_tier": "silver",
      "utm_source": "google",
      "utm_medium": "cpc",
      "utm_campaign": "cassino-sp"
    }
  }'
```

Descubra os IDs com `GET /api/v1/companies` e `GET /api/v1/niches`. A tela **Integrações / API** do painel mostra esses exemplos já preenchidos com os IDs do ambiente.

## Integrações (catálogo de provedores)

Tela **Integrações** (`/integrations`): catálogo orientado a dados dos provedores disponíveis, com busca e filtros por canal/status. O catálogo é definido em `src/lib/integrations/registry.ts` (nova integração = uma entrada lá + validador/envio); o **status é por empresa** e as credenciais ficam criptografadas (AES-256-GCM, chave de `INTEGRATION_ENCRYPTION_KEY` ou `AUTH_SECRET`) em `crm_multi.provider_connections` (**migration 0005** — rode `npm run db:migrate`).

| Provedor | Canal | Validação no wizard |
|---|---|---|
| Resend | E-mail | `GET /domains` (403 = chave só de envio, aceita com aviso) |
| Amazon SES | E-mail | `GetAccount` v2 assinado (SigV4, sem SDK) |
| SMTP | E-mail | handshake + login (`verify`) |
| Brevo | SMS | `GET /v3/account` |
| Twilio | SMS | `GET /Accounts/{sid}` |
| WhatsApp Meta | WhatsApp | `GET /{phone-number-id}` na Graph API |
| Telegram Bot | Telegram | `getMe` |
| OpenAI (ChatGPT) | IA | `GET /v1/models` com a chave |
| Anthropic (Claude) | IA | `GET /v1/models` (`x-api-key`) |
| OpenRouter | IA | `GET /api/v1/models` (gateway multi-modelo, formato `vendor/modelo`) |
| xAI (Grok) | IA | `GET /v1/models` |
| Baidu ERNIE (Qianfan) | IA | Troca API Key + Secret Key por `access_token` OAuth |

**IA/LLMs (canal `ai`):** os 5 provedores alimentam o SDR/AI Steps do chat e o bot/personalização do CX (`src/lib/chat/ai.ts` → `ai-providers.ts`). Resolução por empresa: conexão conectada no wizard (primeira na ordem do catálogo) > `.env` (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `XAI_API_KEY`, `BAIDU_ERNIE_API_KEY`+`BAIDU_ERNIE_SECRET_KEY`, modelos via `*_MODEL`, override `AI_PROVIDER=openai|chatgpt|anthropic|claude|openrouter|xai|grok|baidu-ernie|ernie`). Sem credencial, os fallbacks determinísticos atuais seguem valendo. ERNIE pode ter restrição regional na Baidu.

Fluxo: card → wizard (`/integrations/[provider]`) por etapas (credenciais → remetente → revisar), com **Salvar rascunho** (status *Em configuração*) ou **Testar e conectar** (valida ao vivo; sucesso = *Conectada*, falha = *Erro* com a mensagem do provedor). Vários provedores por canal podem coexistir; nas campanhas vale a ordem do registry, com **fallback automático apenas em erro transitório** (timeout/rede, 429, 5xx) — erro de conteúdo falha sem tentar o próximo. Sem provedor conectado (nem no banco, nem via `.env` legado), o canal roda **simulado**. Segredo em branco no wizard = manter o salvo; desconectar apaga a conexão.

## Pool de envio de e-mail (várias contas simultâneas, cota e limite por hora)

No topo da tela **Integrações**, o **Pool de envio de e-mail** permite cadastrar **várias contas do mesmo serviço** (ex.: 5 SMTPs, 2 Resend, 1 SES) por empresa e ativá-las **ao mesmo tempo** nas campanhas. Para cada conta você define:

- **Quantidade que a conta aceita (cota)** — ex.: `3.000`, com período **por dia**, **por mês** ou **no total** da conta; vazio = ilimitado;
- **Limite de envio por hora** — ex.: `200`; vazio = ilimitado. É uma **janela móvel de 60 minutos**, somando todas as campanhas da empresa (e e-mails de teste);
- **Ativa/desativada** no pool, sem apagar a credencial.

Como funciona (**migration 0016** — rode `npm run db:migrate`): as contas vivem em `crm_multi.email_sender_accounts` (credenciais criptografadas AES-256-GCM, como no catálogo) e cada envio reserva uma linha em `crm_multi.email_send_events` antes de chamar o provedor (reserva atômica sob advisory lock, para lotes concorrentes não estourarem o teto) e fecha como `sent`/`failed` — **tentativa que falhou não consome cota**. A distribuição é **proporcional à capacidade**: uma conta de 500/hora recebe ~5× os envios de uma de 100/hora, contas iguais alternam, e quem bate a cota ou o limite da hora **sai da rotação** até a janela liberar. Se nenhuma conta tiver folga, as entregas **ficam pendentes** (resumo do lote traz `deferred`) e o `dispatch`/cron retoma depois — nunca viram `failed` nem `simulated` por falta de capacidade. Erro transitório (timeout/429/5xx) tenta outra conta do pool com folga. A entrega registra qual conta enviou (`campaign_deliveries.sender_account_id`/`sender_label`).

Regras de precedência: **com contas no pool, o canal e-mail das campanhas usa só o pool** (se a campanha fixar um provedor no editor, usa as contas daquele serviço). Sem nenhuma conta no pool, vale o comportamento legado (conexão do catálogo > `.env` > simulado). O botão **Importar conexões atuais** copia Resend/SES/SMTP já conectados no catálogo para o pool (sem limites) como ponto de partida. Cota por dia/mês segue o calendário **America/Sao_Paulo**. Domínio puro e testes em `src/lib/email/sender-pool-domain.ts`; serviço em `src/lib/email/sender-pool.ts`.

## Campanhas (SMS, WhatsApp, e-mail, Telegram)

Tela **Campanhas**: crie configurando empresa/nicho, canais, mensagem de cada canal (com variáveis do lead) e público (etapa/origem/busca/score mínimo, com prévia de quantos leads entram e quantos têm contato por canal). Salve como rascunho, agende ou envie na hora; no detalhe você acompanha as entregas (pendente/enviada/simulada/falhou/ignorada), pausa/retoma, cancela, reenvia falhas e duplica.

Provedores: prefira conectar pelo wizard em **Integrações** (credencial por empresa, no banco). As variáveis do `.env`/`.env.local` (ver `.env.example`) seguem como **fallback global**; canal sem provedor roda **simulado**:

| Canal | Real | Alternativa |
|---|---|---|
| E-mail | Resend / Amazon SES / SMTP (`SMTP_HOST/PORT/USER/PASS`, `EMAIL_FROM`) | `EMAIL_WEBHOOK_URL` (POST JSON) |
| WhatsApp | Meta Cloud API (`WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`) | `WHATSAPP_WEBHOOK_URL` (POST JSON) |
| SMS | Brevo / Twilio (`TWILIO_ACCOUNT_SID/AUTH_TOKEN`, `FROM` ou `MESSAGING_SERVICE_SID`) | `SMS_WEBHOOK_URL` (POST JSON) |
| Telegram | Bot API (`TELEGRAM_BOT_TOKEN`); destinatário = `metadata.telegram_chat_id` do lead | — |

Agendamento/cron (a cada minuto, processa agendadas vencidas e continua lotes):

```bash
curl -X POST http://localhost/api/v1/campaigns/dispatch \
  -H "Authorization: Bearer $CRM_API_KEY" -H "Content-Type: application/json" -d '{ "limit": 100 }'
```

> WhatsApp (Meta): o envio usa mensagem de texto simples — válido dentro da janela de 24h da conversa; fora dela a Meta exige template aprovado (troque o payload em `src/lib/campaign-providers.ts` para `type:"template"`). O envio em lote é síncrono por chamada (limitado por `limit`); para volumes muito grandes, rode o `dispatch` via cron ou mova `processCampaignBatch` para uma fila (ex.: BullMQ/Redis).

## Login e perfis (painel web)

Todas as telas exigem login (middleware + sessão HMAC em cookie `httpOnly`); a API `/api/v1` continua **somente por API Key**. Usuários vivem em `crm_multi.users` (senha scrypt), com papéis:

| Perfil | Acesso |
|---|---|
| `admin` | Tudo: leads, pipeline, nichos/empresas (CRUD) e gestão de usuários |
| `operator` | Leads e pipeline (criar/editar/mover); nichos/empresas somente leitura |
| `viewer` | Somente leitura em tudo |

Opcionalmente, um usuário pode ser restrito a uma **empresa** (`company_id`): ele só enxerga leads dela. A tela **Usuários** (`/settings/users`, só admins) cria/desativa contas; **Meu perfil** (`/profile`) permite trocar nome e senha.

```bash
# .env.local: AUTH_SECRET + ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME
npm run auth:seed-admin   # cria/atualiza o admin inicial
```

Variáveis: `AUTH_SECRET` (segredo de assinatura da sessão, obrigatório) e `AUTH_COOKIE_SECURE=true` apenas se quiser forçar o cookie `Secure`.

## Aplicações (módulo admin de edição)

Tela **Aplicações** (`/admin/apps`, item *Aplicações* no grupo Sistema da sidebar) e API
`/api/admin/apps/*` para **somente `admin`** — a checagem acontece no middleware (redirect),
na página e, principalmente, em todas as rotas da API via `requireAdminApi` (sessão do painel;
401 sem sessão, 403 para `operator`/`viewer`, com proteção CSRF por Origin nas mutações).
Usuários são `crm_multi.users` com sessão HMAC, como no resto do painel.

| Tabela | Papel |
|---|---|
| `applications` | Cadastro editável: `name` (único case-insensitive), `description`, `version` semântica, `status` (`active`/`inactive`/`draft`), `icon_url`, `settings`/`metadata` JSONB, `updated_by`, `updated_at` |
| `app_versions` | Snapshot imutável por edição: `version_number` sequencial por app, `semver`, `snapshot`, `change_summary`, `source_version_id` (origem quando nasce de rollback), `created_by` |
| `app_audit_log` | Trilha campo a campo: `user_id`, `action` (`created`/`updated`/`status_changed`/`rollback`), `field`, `old_value`, `new_value`, `created_at` |

Modelo em `src/db/schema.ts`; migration canônica **`0007_admin_apps.sql`** (rode `npm run db:migrate`).
A migration também semeia as 3 aplicações iniciais do workspace (CRM Multi, iGaming App
(Twenty) e Integration Service) já com versão 1 e auditoria. Novas aplicações podem ser
cadastradas pela tela **Nova aplicação** (`/admin/apps/nova`, botão na listagem) ou por
`POST /api/admin/apps` — nascem com a versão 1 no histórico e o registro de auditoria do
cadastro na mesma transação.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/admin/apps?q=&status=&page=&limit=` | Lista paginada/filtrável (nome/descrição, status) |
| POST | `/api/admin/apps` | Cadastra nova aplicação (201; nasce com versão 1 + auditoria; nome duplicado = 409) |
| POST | `/api/admin/apps/icon-upload` | Upload binário do ícone (multipart, campo `file`; PNG/SVG ≤512 KB validados pelos bytes) — devolve data URI para o formulário |
| GET | `/api/admin/apps/:id` | Detalhe |
| PUT | `/api/admin/apps/:id` | Edição completa — exige `expected_updated_at` |
| PATCH | `/api/admin/apps/:id/status` | Ativa/desativa (ou volta a rascunho) |
| GET | `/api/admin/apps/:id/history` | Versões com diff vs. anterior + auditoria |
| POST | `/api/admin/apps/:id/rollback` `{version_id \| version_number}` | Reverte criando **nova** versão |

Regras (Zod em `src/lib/validators.ts`, servidor sempre valida): `name` 3–100 e único;
`description` ≤ 500; `version` semântica `x.y.z`; `status` no enum; ícone por URL de imagem
(PNG/SVG/JPG/WebP), data URI base64 de até 512 KB, ou **upload de arquivo PNG/SVG** pelo
endpoint `icon-upload` (validação pela assinatura/conteúdo dos bytes — assinatura PNG ou SVG
sem `<script>`/handlers — com conversão para data URI; o servidor nunca busca URL externa,
sem SSRF). O upload sozinho não persiste: o data URI entra no formulário e é salvo/versionado
como qualquer outro campo;
`settings`/`metadata` objetos JSON com teto de tamanho. **Concorrência otimista:** o `PUT`
exige o `updated_at` visto na tela; se outro admin salvou antes, a API responde **409** com o
`current_updated_at` e a tela pede recarregar. Cada salvamento roda em **uma transação**
(aplicação + snapshot em `app_versions` + linhas em `app_audit_log`); rollback idêntico ao
estado atual responde 422. Respostas usam o envelope do projeto (`{success, data, message?, error}`).

Na tela de edição (`/admin/apps/:id`): abas **Dados Gerais**, **Configurações** e **Metadados**
(JSON com validação em tempo real), **Preview** ao vivo antes de salvar, confirmação com o diff
campo a campo antes de gravar e aba **Histórico** com versões, diffs, auditoria e rollback
confirmado. A listagem tem busca, filtro por status, paginação e ativar/desativar com confirmação.
O cadastro (`/admin/apps/nova`) usa as mesmas regras, preview ao vivo e modal de confirmação;
ao criar, a tela abre a edição da aplicação recém-cadastrada.

Arquivos do módulo:

```
db/migrations/0007_admin_apps.sql        tabelas + constraints + seed
src/lib/admin-apps-domain.ts             lógica pura (snapshot/diff/rollback/ícone/concorrência)
src/lib/admin-apps.ts                    serviço transacional + guard requireAdminApi
src/app/api/admin/apps/**                rotas REST (admin)
src/app/admin/apps/**                    listagem, nova e edição (server components)
src/components/admin-app-create-form.tsx formulário de cadastro (validação + preview + confirmação)
src/components/admin-app-icon-field.tsx  campo de ícone: URL/data URI/upload PNG-SVG
src/components/admin-app-form.tsx        formulário com abas, preview, histórico e modais
src/components/admin-app-status-toggle.tsx  ativar/desativar a partir da listagem
src/lib/__tests__/admin-apps-*.test.ts   testes de domínio, schemas e integração com banco
```

Testes: `npm test` (domínio, Zod e contrato HTTP das rotas com RBAC — não precisa de banco).
A integração com PostgreSQL real é opt-in e limpa os próprios dados ao final:

```bash
npm run db:migrate   # aplica a 0007
ADMIN_APPS_DB_TEST=1 npx vitest run src/lib/__tests__/admin-apps-db.integration.test.ts
```

Para estender: novo campo editável = coluna em `applications` + chave em `ApplicationFields`
(`src/db/schema.ts`) + label em `APP_FIELD_LABELS` + regra no schema Zod + aba/campo no
formulário — diff, versão e auditoria passam a cobri-lo automaticamente.

## Leads: importação, exportação, campos dinâmicos, paginação e webhooks

Rode `npm run db:migrate` (aplica a **0006**, com backfill de `niches.custom_fields` → `lead_fields`).

**Campos dinâmicos (`/settings/lead-fields`, admin).** O schema efetivo de um nicho/empresa mescla o legado
(`niches.custom_fields`) com `lead_fields` (globais do nicho, depois específicos da empresa sobrescrevendo por
`key`). Tipos: `text|email|phone|number|date|select|multiselect|checkbox|textarea|url` (`boolean` legado vira
`checkbox`), com `required`/`unique` (por empresa)/`default_value`/`options`/regras (`min,max,min_length,
max_length,regex,mask`), ordem via drag & drop ou setas e flags `show_in_list`/`filterable`. Desativar preserva
dados; excluir só sem dados. Toda mudança é auditada. Os **valores** seguem em `leads.metadata` (JSONB com GIN
da 0001 — sem coluna duplicada nem rewrite da tabela) e a API os expõe como `custom_fields` (metadata sem
`tags`/`follow_up_at`/`optout*`); o formulário renderiza os campos do schema na ordem e valida no servidor.
REST: `GET/POST /api/v1/lead-fields`, `PATCH/DELETE /api/v1/lead-fields/:id`, `POST /api/v1/lead-fields/reorder`.

**Importação (`/import`, wizard em 5 etapas).** Origem: arquivo `.csv/.tsv/.txt/.xlsx/.xls/.json` (20 MB,
BOM/delimitador `, ; tab |` detectados ou manuais, linha do cabeçalho configurável), colar texto ou colar JSON.
Prévia (20 linhas) → mapeamento de colunas para campos nativos, dinâmicos, `tags`/`external_id`, ignorar ou
**criar campo novo inline** → deduplicação configurável (`auto|email|phone|cpf|document|external_id|email+phone`
× `skip|update|create`) → pré-validação linha a linha → execução em **fila por chunks de 500**
(`POST /api/imports` cria o job; `POST /api/imports/:id/dispatch` processa o próximo chunk — retomável;
`GET /api/imports/:id` para polling) → relatório com totais e **download do CSV de erros**.
**Envio em chunks:** o wizard manda as linhas em fatias de ~1,4 MB (primeiro chunk na criação do job,
demais em `POST /api/imports/:id/rows`) — imports de qualquer tamanho funcionam na **Vercel**, que
limita o corpo de cada request a ~4,5 MB. O mesmo teto vale para outras uploads: imagens do editor
de e-mail (padrão 4 MB na Vercel, 5 MB fora; use o storage S3/R2 — o filesystem da Vercel é
somente leitura) e import de segmentos CSV (`/igaming/segments/import`, 4 MB na Vercel). Normalizações:
e-mail minúsculo, telefone E.164 (`+55…` assumido sem DDI), tags minúsculas; células são anti-CSV-injection na
saída. Limites por env: `LEAD_IMPORT_MAX_ROWS` (padrão 100000). Auditoria em `lead_imports` (ator, hash SHA-256
do arquivo, contagens).

**Exportação (botão Exportar na lista, sessão do painel).** Formatos `csv` (BOM Excel, delimitador escolhível),
`xlsx` (cabeçalho estilizado + autofilter + freeze), `json`, `txt`, `tsv`; seleção de colunas (nativas +
dinâmicas, “incluir inativos”), respeitando busca/filtros/ordenação atuais e nome
`leads_{empresa}_{AAAAMMDD_HHmm}.{ext}`. Pequeno (≤ `LEAD_EXPORT_SYNC_THRESHOLD`, padrão 10000) gera na hora;
grande fica `queued` (**202**) e conclui com `POST /api/export/:id/dispatch`, com download em
`GET /api/export/:id` (válido por 24h). Tudo auditado em `lead_exports` com rate limit
`LEAD_EXPORT_RATE_LIMIT_PER_HOUR` (padrão 10/h/usuário). O legado `GET /api/export?format=&columns=&delimiter=`
continua funcionando sobre o mesmo motor.

**Paginação e listagem.** Server-side com estado na URL (deep-link/refresh): busca com **debounce de 300ms**,
filtros empresa/nicho/etapa/origem/tag/período e campos `filterable` (`cf_<campo>=valor`), ordenação por coluna
(`sort/order`), seletor 10/25/50/100, “ir para página”, contador `X–Y de Z` e colunas `show_in_list`.
`GET /api/v1/leads` aceita `per_page` (alias de `limit`), `sort`, `order`, `tag`, `created_from/to`, `cf_*` e
**cursor** (`pagination.next_cursor`, para volumes grandes); o `COUNT(*)` é cacheado por 15s por filtros
(invalidado em escritas). Índices da 0001 cobrem empresa/nicho/status/created_at/GIN(metadata)/unicidades;
índices extras podem ser criados **concorrentes** em operação (comandos comentados na 0006).

**Inputs (design system).** Componentes em `src/components/form-fields.tsx` (`TextInput`, `EmailInput`,
`PhoneInput`, `SelectInput`, `MultiSelectInput`, `CheckboxInput`/`SwitchInput`, `RadioGroupInput`,
`TextareaInput`, `DateInput`, `NumberInput`, `UrlInput`, `TagInput`, `FileInput`, `PasswordInput`,
`DynamicFieldInput`): label associado, `required`+`aria-required`+asterisco, `aria-describedby`/`aria-invalid`,
erro `role="alert"`, tamanhos `sm/md/lg`, autocomplete correto, telefone `type=tel` (nunca `number` para
telefone/CEP), foco visível e WCAG 2.1 AA. `npm run check:inputs` impede inputs nativos novos fora do design
system (arquivos legados têm baseline que só pode diminuir).

**Webhooks de entrada.** `POST /api/v1/leads/webhook/{provider}` (ManyChat, Zapier, Make, Typeform, Google
Forms, custom) com segredo em `x-webhook-secret`/`Authorization: Bearer` — o segredo identifica
empresa+nicho no mapeamento cadastrado em **Campos do lead → Webhooks de entrada** (ou `lead_webhook_mappings`).
Mapeamento JSON path → campo (`custom:<key>` p/ dinâmicos; ManyChat: `payload.user` desembrulado e
`first_name+last_name` → nome). Faz upsert com a mesma deduplicação da API; falhas viram DLQ em
`lead_webhook_deliveries` e são reprocessadas por `POST /api/v1/leads/webhook/{provider}/dispatch`.

## Telas

- **Dashboard** — KPIs, por etapa, por nicho e leads recentes.
- **Leads** — tabela com busca/filtros (empresa, nicho, etapa, origem), detalhe com timeline, edição e campos do nicho renderizados dinamicamente.
- **Pipeline** — kanban por etapa com drag & drop.
- **Campanhas** — criação multicanal (SMS/WhatsApp/e-mail/Telegram) com templates por canal, audiência com prévia, agendamento, envio em lotes e relatório de entregas.
- **Nichos** — CRUD com editor de funil (`chave | rótulo | cor` por linha) e de campos customizáveis (JSON).
- **Empresas** — CRUD com vínculo a nichos.
- **Topo** — seletor global de empresa/nicho (cookie) + busca global de leads (⌘K).
- **Detalhe do lead** — tags e follow-up (em `metadata`), nota livre na timeline; tags aparecem na lista.
- **Dashboard** — seções de follow-ups vencidos/para hoje e atividade recente.
- **Importar** (`/import`) — wizard CSV/TXT/Excel/JSON/colar com prévia, mapeamento (incl. criar campo), dedup configurável e relatório de erros; jobs via `/api/imports`.
- **Campos do lead** (`/settings/lead-fields`, admin) — CRUD/reordenação/validação de campos dinâmicos por nicho/empresa com preview, auditoria e mapeamentos de webhook; reflete em form, importação e exportação.
- **Exportar** (diálogo na lista de leads) — CSV/Excel/JSON/TXT/TSV com colunas escolhíveis, filtros atuais, arquivo em 24h e auditoria (`/api/export/jobs`, `/api/export/:id`).
- **Pipeline** — busca rápida nos cards; **score automático** no upsert quando não informado (contato completo + sinais do nicho, ex.: `primeiro_deposito`).

## CX Suite — Atendimento, Conhecimento, Automação, IA, Marketing, Segmentação e Analytics

A especificação "Plataforma Unificada de Atendimento, Conhecimento, Automação e Marketing (CX Suite)" foi **adaptada à stack deste projeto** (em vez de um monorepo Python/Redis separado): Next.js Route Handlers + Zod + Drizzle/PostgreSQL (schema `crm_multi`), reaproveitando o que já existia.

**Mapeamento spec → CRM Multi**

| Spec (8 módulos) | Implementação aqui |
|---|---|
| Multi-tenant (`tenant_id`) | `companies.id` (`company_id` em todas as tabelas `cx_*`, FK) |
| Customer/Contact/Lead unificado | `leads` existente (metadata JSONB: plano, tags, LTV, consentimentos, opt-out) |
| M1 Tickets/Inbox/360°/SLA | `cx_tickets`, `cx_ticket_messages` (dedup por `channel_message_id`), `cx_ticket_events`; inbox de chat existente (`chat_conversations`, 0009) continua sendo a camada de conversa; 360° agrega lead+tickets+conversas+campanhas+artigos+atividades |
| M2 Knowledge | `cx_articles` (+versões/feedback/links), busca **híbrida** vetor (embedding JSONB determinístico) + BM25-like; embeddings com provider real podem trocar o mock sem mudar o domínio (`src/lib/cx/domain.ts`) |
| M3 Automação/Roteamento/Aprovações | `cx_routing_rules` (DSL segura sem `eval`), `cx_queues`/`cx_agent_profiles` (least-busy/skill/round-robin), `cx_workflows`/`cx_workflow_runs` (retry → DLQ), `cx_approvals` multinível; autoatendimento = fluxos/sequências do módulo de chat (0009) |
| M4 IA (bot RAG, transcrição) | `cx_bots`/`cx_faq_entries`/`cx_bot_conversations` sobre KB+FAQ, com **redação de PII antes do provider**; usa `src/lib/chat/ai.ts` (OpenAI via env) quando há chave, senão mock determinístico. Transcrição em **chunks REST** (Route Handlers não têm WebSocket): `POST /cx/transcriptions` + `POST /cx/transcriptions/:id/segments` |
| M5 Marketing (jornadas, scoring) | Campanhas/provedores **existentes** (0004/0005: Resend/SES/SMTP, WhatsApp, SMS, Telegram; sem provedor = simulado); camada nova: `cx_journeys`/`cx_journey_enrollments`, `cx_lead_scoring_rules` (+behavioral, limiar MQL=50 → `lead.mql`), `cx_email_events` (open/click/unsubscribe bloqueia envios) |
| M6 Segmentos/Personalização | `cx_segments` (definição AND/OR/NOT validada, avaliação sobre leads+ticket aberto), `cx_content_variants` sempre **draft** (aprovação humana), `cx_ab_tests` |
| M7 Analytics/ROI/A-B | `cx/analytics/{email,support}`, ROI com atribuição first/last/linear sobre deliveries+cliques, teste z de duas proporções, export CSV em streaming, `cx_alert_rules` |
| Transversal (outbox, auditoria, flags) | `cx_outbox_events` + `cx_audit_log` (toda mutação emite), `cx_feature_flags` por empresa; erros no envelope do projeto (`{success,error}`), paginação page/limit (+`next_cursor`) |
| Auth | Mesma do chat: **API Key OU sessão do painel** (`chatContext`); escrita via sessão exige `operator`/`admin` (`viewer` lê) |

Migration canônica **`0010_cx_suite.sql`** (30 tabelas `cx_*`, idempotente) + espelho Drizzle em `src/db/schema.ts`. Domínio puro testável em `src/lib/cx/domain.ts`; serviços em `src/lib/cx/service.ts`; rotas em `src/app/api/v1/cx/**` (OpenAPI resumido em `GET /api/v1/cx/openapi`). Telas do painel: **Atendimento** (`/support`), **Conhecimento** (`/knowledge`), **Automação** (`/automation`), **Insights CX** (`/insights`) — grupo "Atendimento & CX" na sidebar.

```bash
npm run db:migrate     # aplica 0010 (entre outras)
npm run db:seed-cx     # demo idempotente: 4 artigos, FAQ, fila, regra, workflow, scoring, segmento, jornada
npm run smoke:cx       # requer dev server no ar (CX_SMOKE_BASE=http://localhost:3107 npm run dev -- -p 3107)
npm test               # inclui src/lib/cx/__tests__/domain.test.ts (SLA, DSL, PII, scoring ×16, segmentos, atribuição, A/B)
```

Rotas principais: `POST/GET /cx/tickets`, `GET/PATCH /cx/tickets/:id`, `POST /cx/tickets/:id/{messages,viewing,csat,merge,route-apply}`, `GET /cx/tickets/:id/suggested-articles`, `POST /cx/ingest/:channel`, `GET /cx/customers/:leadId/360`, `POST /cx/sla/check`, CRUD `cx/kb/*`, `cx/routing-rules (+simulate)`, `cx/workflows (+:id/run)`, `cx/approvals (+:id/decide)`, `cx/bots/chat (+handoff, metrics)`, `cx/transcriptions`, `cx/journeys (+enrollments/run)`, `cx/leads/:leadId/recompute-score`, `cx/segments (+evaluate/members)`, `cx/content/personalize`, `cx/ab-tests (+evaluate)`, `cx/analytics/*`, `cx/alerts (+evaluate)`, `cx/feature-flags`.

**Critérios de aceite — status honesto:** ✅ ingestão deduplicada/threading, sugestão da KB no ticket, feedback ≥3 → revisão, DSL inválida rejeitada, simulate dry-run, workflow retry→DLQ, aprovação 2 níveis com auditoria, bot com citação + PII redigida, handoff→ticket, scoring MQL→`lead.mql`, unsubscribe bloqueando envios, segmento enterprise/engajado/sem-ticket, variante IA sempre draft, A/B detectando vencedor a 10%, ROI por atribuição, export CSV streaming — cobertos por testes de domínio e smoke HTTP (9/9). ⚠️ Limitações/adaptações: sem WebSocket (transcrição por chunks REST), sem pgvector/OpenSearch/Redis/Celery (embedding JSONB + Postgres; fila = padrão de jobs retomáveis já usado nas campanhas), "≤5s/<300ms p95" dependem do ambiente (sem infra de carga dedicada), E2E Playwright não incluído (smoke HTTP + Vitest no lugar), CSAT/merge/split básicos, autoatendimento reutiliza os fluxos do chat.

## iGaming Engagement — CRM, gamificação, bônus, jackpots, IA e analytics

A especificação "Plataforma de Engajamento e Retenção para iGaming" (6 módulos) foi **adaptada à stack deste projeto** (monólito modular Next.js + Postgres; sem Kafka/WebSocket — event store no Postgres + dispatch por cron + SSE de ranking), no mesmo espírito da CX Suite. Arquitetura completa, decisões e limites honestos: **`docs/igaming-architecture.md`**.

**Mapeamento spec → implementação**

| Módulo | Implementação |
|---|---|
| Transversal | Tenant=`companies.id`; auth API Key **ou** sessão (`viewer` lê); `Idempotency-Key` aceito; `ig_audit_log` em toda mutação; **ledger imutável** `ig_ledger_entries` (único por `company_id+idempotency_key`) |
| 1 CRM Automation | **Jornadas DAG** (`ig_journeys`/`versions`/`runs`/`event_log`): gatilhos por evento/agendamento/segmento, condição (DSL AND/OR/NOT com `between`/`contains`/`matches_regex`/agregados), delay (fixo/horário/dia/semana/próxima sessão), A/B determinístico + holdout, versionamento/rollback, `simulate` dry-run, run ativa única por jogador; **Automation Rules** if-then com acumuladores (janela + milestone), prioridade, rate-limit, `else_actions`; **Segmentos** estáticos/dinâmicos com preview e export CSV mascarado; **Canais** email/SMS/WhatsApp/Telegram reais (provedores existentes) + push/popup/viber/IVR simulados, cascata de fallback, opt-in rígido, quiet hours/freq cap por jogador, templates versionados, webhook de status |
| 2 Gamificação | **Missões** diárias/semanais/sazonais/lifetime com cadeias e claim automático/manual; **níveis/XP** com recompensa por nível; **Torneios** (max bet/multiplier/rounds/points) com leaderboard REST + **SSE** e premiação idempotente; **Medalhas** por regra; **Loja** com resgate transacional (estoque/limite/saldo), fulfillment manual p/ físicos; **Minijogos** (roleta/raspadinha/caixa/giro) com RNG semeado auditável, limites/cooldown no servidor e χ² em `GET /minigames/{key}/stats` |
| 3 Bonus Engine | Templates (cashback, giros, % depósito com teto, sem depósito, torneio, reembolso, pontos) com **orçamento/cap diário transacionais**; ciclo `issued → activated → wagering → completed/expired/cancelled`; wagering em tempo real com contribuição por jogo; valor dinâmico por LTV/churn |
| 4 Jackpots | Progressivo/fixo/network/local (mini→grand), contribuição % do jogador+operadora, gatilho por probabilidade determinística por `bet_id` ou flag do jogo, obfuscação de saldo, histórico e reconciliação; pagamento atômico com ledger |
| 5 IA | Churn (logístico explicável), LTV, next-best-action e anomalia — modelos de referência **determinísticos com features+explicações por predição**, versionamento em `ig_ai_models`, scoring online/batch, **AUC e drift calculados** (`/ai/evaluate`, `/ai/drift`); scores viram atributos de segmento/jornada. Modelo treinado com dados do operador pode plugar nos mesmos endpoints |
| 6 Reporting | `GET /igaming/analytics/overview` (DAU/MAU, GGR/depósitos 30d, funil de mensagens, bônus, missões, jackpots, churn médio, top jogadores) e `/analytics/campaigns` (funil + runs/variantes por jornada); tela **iGaming** (`/igaming`, grupo "iGaming" na sidebar) |

Event bus: `POST /api/v1/igaming/events` — **idempotente por `event_id`** (replay = `duplicate:true`, zero reprocessamento); o despacho (regras → torneios → missões → wagering → jackpots → XP → medalhas → gatilhos de jornada → IA) é síncrono e cada passo é isolado (falha vira efeito registrado). Assíncronos (delays, expirações, agendados) rodam no cron `POST /api/v1/igaming/dispatch`.

```bash
npm run db:migrate          # aplica 0011_igaming_engagement.sql (32 tabelas ig_*)
npm run db:seed-igaming     # demo: jogadores, níveis, bônus, missão, minijogo, jackpot, torneio, segmento, regra, jornada
IG_SMOKE_BASE=http://localhost:3107 npm run smoke:igaming   # 36 checks HTTP ponta a ponta (requer server no ar)
```

Rotas principais (65 paths em `GET /api/v1/igaming/openapi`): `players (+ledger/points/optout/scores)`, `events (+batch)`, `journeys (+publish/rollback/simulate/enroll/runs)`, `journey-runs/{id}/process`, `rules`, `segments (+preview/evaluate/members/export.csv)`, `templates (+render-preview)`, `messages (+webhook)`, `missions`, `player-missions/{id}/claim`, `levels`, `tournaments (+join/leaderboard/finish/stream)`, `medals`, `store-items/{id}/redeem`, `redemptions/{id}/status`, `minigames/{key}/play|stats`, `bonus-templates`, `bonuses (+activate/cancel)`, `jackpots (+contribute/win/history)`, `ai/{models,score,score-batch,evaluate,drift}`, `analytics/{overview,campaigns}`, `dispatch`.

**Critérios de aceite — status honesto:** ✅ idempotência de eventos/bônus/jackpot/resgates, run ativa única de jornada, cascata + bloqueio sem opt-in, quiet hours/cap, milestone de acumulador, missão expirada não reivindicável, saldo nunca negativo no resgate, orçamento de bônus nunca excedido, wagering por contribuição, seed auditável + χ², scoring explicável com AUC/drift calculados — cobertos por `src/lib/igaming/__tests__/domain.test.ts` (22 testes) e pelo smoke (36/36 em produção). ⚠️ Sem Kafka/Redis/WebSocket nem garantias de p95/5k ev/s medidas (dependem de infra de carga); segmentos avaliados em memória (push-down SQL p/ 1M fica como evolução); push/Viber/IVR/popup simulados sem provedor; IA é referência explicável (o AUC ≥ 0,75 da spec só se afirma com o dataset rotulado do operador, via `/ai/evaluate`); editor visual de jornada é JSON (canvas de flows do chat pode ser reusado depois).

## Automação de CRM & Gamificação — spec v2 (iGaming, tempo real)

A especificação **"Plataforma de Automação de CRM & Gamificação (iGaming)"** foi implementada como uma **camada sobre o módulo iGaming existente** (migration **`0017_igaming_crm_automation.sql`**), reusando event bus, jornadas, canais, gamificação e IA já operantes — em vez de criar um sistema paralelo. Arquitetura e decisões honestas: **`docs/igaming-architecture.md`** (seção "spec v2").

**Mapeamento spec → implementação**

| Bloco da spec | Onde está | Status |
|---|---|---|
| 1. Event Ingestion (REST idempotente) | `POST /igaming/events` — agora aceita **o contrato da spec** (`event_name`, `player_id` do operador, `timestamp`, `properties`) com normalização de nomes (`deposit_completed`→`deposit.completed`, …); idempotência por `event_id` (event store Postgres, no lugar do Kafka — ver ADRs) | ✅ |
| 2. Message Broker | Event store `ig_events` (único por empresa+event_id) + `POST /igaming/dispatch` retomável; ordenação por jogador via processo síncrono do ingest | ✅ adaptação (sem Kafka; throughput = Postgres/processo) |
| 3. Rules & Journey Engine | Já existia (0011) + **novos**: `wait_for_event` com **timeout** (ramo `next_timeout` — ex. "aguarde depósito 24h; se não vier, lembrete por SMS"), **cool-down** de reentrada (`settings.journey_cooldown_hours`), frequency cap **por canal** (`attributes.frequency_caps`) | ✅ |
| 4. Segmentation Engine | Segmentos dinâmicos/DSL já existiam + **novos**: **RFM** (`POST /rfm/run` — scores 1–5 R/F/M + clusters champions/loyal/potential/at_risk/hibernating/new em `ig_players.rfm_score/rfm_cluster`, visíveis em segmentos/regras), **importação CSV** (job assíncrono `POST /segments/import` → `imports/:id/dispatch`, atributos extras por usuário, expiração opcional) e segmentação comportamental via agregados do contexto (`bets_7d`, `deposit_count_total`… já cobrem "jogou X ≥5× em 30d" com acumuladores) | ✅ |
| 5. Gamification & Bonus | Já existia (missões, níveis/XP, torneios, loja, minijogos F2P, bonus engine com orçamento) — ações nativas de jornada (`grant_points`, `grant_bonus`) sem integração externa | ✅ (0011) |
| 5. Banners dinâmicos (plugável) | **`/igaming/banners`** CRUD + **`GET /igaming/banners/for-player?player_id=&slot=`** — servidos conforme **segmento** (avaliação na hora), slot, janela de veiculação (`starts_at/ends_at`) e prioridade (`ig_banners`, 0019) | ✅ (0019) |
| 6. Multichannel Dispatchers | E-mail com **pixel de abertura + link wrapping** (`GET /track/:id/open|click`, `meta.track_opens=false` desliga); **SMS com short links rastreáveis** (`meta` → URLs viram `GET /s/:code`, cliques contam + interação CLICKED; base via `SHORT_LINK_BASE_URL`/`APP_URL`); **push real FCM/APNs** (`src/lib/igaming/push.ts`, JWT RS256/ES256 sem SDK — sem credencial = simulado); **pop-up com posição/timer/imagem configuráveis** (`meta.popup_position`, `meta.popup_timer_seconds`, `meta.image_url` — emitidos no SSE e na inbox); **pop-up/inbox em tempo real** via **SSE** (`GET /players/:id/stream`); **Caixa de Entrada integrada** (`ig_inbox_messages`: listar/lê/badge/excluir, `GET /players/:id/inbox`) | ✅ (0017+0019; SMS/WhatsApp/Telegram já reais com fallback de provedor; push depende de credenciais) |
| 7. Analytics & Attribution | `ig_message_events` (opened/clicked/read/dismissed/**converted**): funil por mensagem, **atribuição de conversão** (depósito em até 24h após envio → `attributed_revenue_30d` em `/analytics/campaigns`), métricas **A/B por variante** (`GET /journeys/:id/ab-results` — open rate/CTR/conversão/uplift vs. holdout com teste z; `POST /journeys/:id/ab-decide` aplica a vencedora automaticamente via split determinístico) | ✅ |
| 2.1 Perfil Unificado | `ig_players` (+`leads`): estáticos, agregados, tags, consents, **`self_excluded`**, **RFM**, `anonymized_at`; contexto enriquecido (`rfm_score`, `rfm_cluster`, `self_excluded` disponíveis em condições) | ✅ |
| 2.6 IA / A/B / Agentes | Churn/LTV já existiam (scores viram atributos); **camada de agentes**: `GET /igaming/agent/tools` (manifesto estilo MCP) + `POST /igaming/agent/invoke` (`campaign_metrics`, `player_summary`, `draft_template`, `suggest_segments`) — determinístico; o `mcp-server` do workspace pode expô-las como tools MCP | ✅ |
| 2.7 Blueprints | `GET /igaming/journey-blueprints` (Onboarding/Engajamento/Retenção/Reativação) + `POST /igaming/journeys/from-blueprint` cria rascunho pronto para ajustar e publicar | ✅ |
| 4.2/4.3 API inbox/interação | `GET /players/:id/inbox?status=unread`, `GET …/inbox/unread-count`, `POST/DELETE …/inbox/:inboxId(/read)`, `POST /messages/:id/interaction` (`CLICKED` etc., dedup 5min) | ✅ |
| 5.1 Idempotência | `event_id` único por empresa (replay = `duplicate:true`, zero reprocessamento); ledger imutável; interações deduplicadas | ✅ |
| 5.3 LGPD/GDPR | **`POST /players/:id/forget`** — right to be forgotten: anonimiza lead+jogador (pseudônimo estável `anon:…`), apaga inbox, autoexclusão permanente; ledger/event store mantidos sem PII de contato (limitação documentada) | ✅ |
| 5.4 Jogo Responsável | **`POST /players/:id/self-exclude`** — verificação **imediatamente antes de qualquer envio, em qualquer canal** (inclusive transacionais e filas antigas) → `skipped_self_excluded`; revogável via `excluded:false` | ✅ |
| 5.5 Multi-tenancy | `company_id` em tudo (tenant = `companies.id`) | ✅ (0011) |

**Novas tabelas (0017):** `ig_inbox_messages`, `ig_message_events`, `ig_segment_imports` + colunas `self_excluded/rfm_score/rfm_cluster/anonymized_at` em `ig_players`.
**Complementos (0019):** `ig_short_links` (short links SMS rastreáveis), `ig_banners` (banners dinâmicos) + colunas `position/timer_seconds/image_url` em `ig_inbox_messages` (config de pop-up).

**Latência (spec: <2s p95 ingestão→pop-up):** o despacho síncrono do ingest dispara mensagem popup/inbox no mesmo request (sem fila intermediária) e o SSE entrega em ~1s; o p95 medido depende do ambiente (sem infra de carga dedicada — não alegado).

```bash
npm run db:migrate                        # aplica 0017–0019
npm run db:seed-igaming                   # demo (inclui jogadores p/ RFM/inbox)
IG_SMOKE_BASE=http://localhost:3107 npm run smoke:igaming   # 30 blocos de checks (spec v2 incluídos)
npm test                                  # + testes de domínio (RFM, timeout, blueprints, A/B, CSV, tracking, banners, short links)
```

## Listas — Top de movimentação dos leads

Módulo **Listas** (`/listas`, grupo Operação na sidebar; migration **`0018_lead_lists.sql`**): ranking dos
leads com **mais movimentação** — depósitos, jogadas, valores e última atividade — calculado **na hora**
sobre os campos importados no `metadata` dos leads (`mov_qtd_depositos`, `mov_qtd_jogadas`,
`mov_total_deposito_brl`, `mov_total_apostado_brl`, `mov_ultima/primeira_jogada_em`,
`mov_ultimo/primeiro_deposito_em`, `faixa`, `mov_classificacao`; ~207k leads na base atual).

**Métricas** (`GET /api/v1/lists/metrics`): `score_geral` (composto em escala log: depósitos ×2 +
jogadas + depositado ×2 + apostado), `depositos_qtd`, `depositos_total_brl`, `jogadas_qtd`,
`apostado_total_brl`, `ultima_jogada` e `ultimo_deposito` (recência, com janela em dias). Totais são
acumulado vitalício do snapshot importado; a janela (`window_days`) vale só para recência.

**Tela**: seletor de métrica/janela/etapa/busca, tabela ranqueada (top 3 destacados) com colunas de
movimentação, **listas salvas** (salva a visão atual — métrica+janela+filtros — reutilizável e
excluível) e **export CSV** do ranking carregado. Paginação por offset ("Carregar mais"; sem COUNT
total — a base é grande).

**API** (auth API Key **ou** sessão; tenant = `company_id`):

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/v1/lists/metrics` | Catálogo de métricas (global; não exige empresa) |
| GET | `/api/v1/lists/top-active?company_id=&metric=&window_days=&niche_id=&status=&faixa=&q=&limit=&offset=` | Ranking (limit máx 200; `has_more`) |
| GET/POST | `/api/v1/lists` | Lista salvas / salva nova (`name`, `metric`, `window_days`, `filters`) |
| GET/PATCH/DELETE | `/api/v1/lists/:id` | Detalhe+membros / edita / remove |

**Performance**: sem índices o top-N varre a tabela (2M+ linhas: ~3–6s no banco remoto). A migration
0018 traz o **runbook** de índices de expressão (`CREATE INDEX CONCURRENTLY` sobre
`(metadata->>'mov_*')`, parciais) para deixar o ranking instantâneo — rode manualmente quando fizer
sentido (CONCURRENTLY não pode ir em migration transacional).

**Testes**: `src/lib/__tests__/lists.test.ts` (catálogo, score composto, validação de params) e
integração opt-in `LISTS_DB_TEST=1 npx vitest run src/lib/__tests__/lists-db.integration.test.ts`
(ordenação por métrica, busca, CRUD de listas contra o banco real).

## Auditoria & logs
Módulo transversal (`src/lib/audit/`, migration `0012`): trilha de auditoria imutável com hash-chain anti-adulteração (`audit_events`), logs estruturados da aplicação (`app_logs`), detecção de anomalias, exportação CSV/JSON e retenção configurável por empresa (`audit_settings`). Tela em **/admin/audit** (Sistema → Auditoria & logs, somente admin) e API em `/api/admin/audit/*` (eventos, logs, stats, verify, export, settings, purge). Detalhes em [docs/audit-logs.md](docs/audit-logs.md).

## Scripts

| Comando | Ação |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Build/start de produção |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run db:migrate` | Aplica `db/migrations/*.sql` (idempotente) + registra a 1ª chave de `CRM_API_KEYS` em `api_keys` |
| `npm run db:studio` | Drizzle Studio (introspecção do schema `crm_multi`) |
| `npm run auth:seed-admin` | Cria/atualiza o usuário admin (de `ADMIN_*` no `.env.local`) |
| `npm run db:seed-igaming` | Seed demo do módulo iGaming (jogadores, bônus, missão, jackpot, jornada…) |
| `npm run smoke:igaming` | Smoke E2E HTTP do iGaming (requer server no ar; `IG_SMOKE_BASE`) |
| `npm test` | Testes Vitest (domínio/schemas/rotas; integração com banco é opt-in via `ADMIN_APPS_DB_TEST=1`) |
| `npm run check:inputs` | Garante que inputs novos usam o design system (`src/components/form-fields.tsx`) |
| `npm run audit:purge` | Expurgo por retenção de auditoria/logs (`--days-audit=365 --days-logs=90 [--company=<uuid>]`) |
