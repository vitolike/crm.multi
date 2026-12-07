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
│   └── 0002_seed.sql             # nichos (iGaming...), empresa demo, leads demo
├── scripts/migrate.mjs           # npm run db:migrate
├── src/
│   ├── app/
│   │   ├── dashboard/            # estatísticas e leads recentes
│   │   ├── leads/                # tabela+ filtros, novo, detalhe (timeline)
│   │   ├── pipeline/             # kanban drag & drop por etapa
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

### Exemplo iGaming (curl)

```bash
curl -X POST http://localhost/api/v1/leads \
  -H "Authorization: Bearer $CRM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "company_id": "<empresa-uuid>",
    "niche_id": "<nicho-igaming-uuid>",
    "name": "Ana Beatriz Souza",
    "cpf": "11111111111",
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

## Telas

- **Dashboard** — KPIs, por etapa, por nicho e leads recentes.
- **Leads** — tabela com busca/filtros (empresa, nicho, etapa, origem), detalhe com timeline, edição e campos do nicho renderizados dinamicamente.
- **Pipeline** — kanban por etapa com drag & drop.
- **Nichos** — CRUD com editor de funil (`chave | rótulo | cor` por linha) e de campos customizáveis (JSON).
- **Empresas** — CRUD com vínculo a nichos.
- **Topo** — seletor global de empresa/nicho (cookie) + busca global de leads (⌘K).
- **Detalhe do lead** — tags e follow-up (em `metadata`), nota livre na timeline; tags aparecem na lista.
- **Dashboard** — seções de follow-ups vencidos/para hoje e atividade recente.
- **Importar** (`/import`) — CSV por arquivo ou colar (colunas `nome,email,cpf,telefone,documento`), com prévia e deduplicação; **Exportar CSV** na lista de leads (`/api/export`, sessão do painel).
- **Pipeline** — busca rápida nos cards; **score automático** no upsert quando não informado (contato completo + sinais do nicho, ex.: `primeiro_deposito`).

## Scripts

| Comando | Ação |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Build/start de produção |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run db:migrate` | Aplica `db/migrations/*.sql` (idempotente) + registra a 1ª chave de `CRM_API_KEYS` em `api_keys` |
| `npm run db:studio` | Drizzle Studio (introspecção do schema `crm_multi`) |
| `npm run auth:seed-admin` | Cria/atualiza o usuário admin (de `ADMIN_*` no `.env.local`) |
