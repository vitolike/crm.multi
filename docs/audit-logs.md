# Auditoria & Logs

Módulo transversal de observabilidade do CRM Multi (migration `0012_audit_logs.sql`):
trilha de auditoria **imutável com hash-chain anti-adulteração**, **logs estruturados**
da aplicação, detecção de anomalias, exportação e retenção configurável por empresa.

- **Tela:** `/admin/audit` (sidebar → Sistema → *Auditoria & logs*; somente `admin`)
- **API:** `/api/admin/audit/*` (sessão `admin`, mesma guarda de `/api/admin/apps`)
- **Código:** `src/lib/audit/` (`domain` puro, `store`, `logger`, `context`, `http`, `validators`)

## Tabelas (schema `crm_multi`)

| Tabela | Papel |
| --- | --- |
| `audit_events` | Trilha append-only: ator, ação, categoria, entidade, `before`/`after`/`detail` redigidos, IP/UA/`request_id`, `prev_hash`/`hash` |
| `app_logs` | Logs estruturados: `level` (`debug`…`fatal`), `module`, `message`, `meta`, `error`, `stack`, `company_id`, `user_id`, `request_id` |
| `audit_settings` | Por empresa (`company_id` NULL = plataforma): `enabled`, `min_level`, `retention_days_audit` (365), `retention_days_logs` (90) |

Ações já instrumentadas: login/logout (sucesso e falha), troca de senha/perfil,
criação/edição/ativação de usuários, CRUD de aplicações do admin (na **mesma transação**
da mutação), exportações e expurgos do próprio módulo, configurações de auditoria e
erros não tratados da API (via `handleApiError` → logger).

## Hash-chain

Cada evento grava `hash = sha256(prev_hash || payload canônico)` (payload canônico em
`domain.auditHashPayload`/`canonicalJson`), serializado por `pg_advisory_xact_lock`.
`GET /api/admin/audit/verify` (e o card da tela) recalculam a cadeia: hash divergente ou
`prev_hash` que não é o predecessor imediato ⇒ adulteração. `prev_hash` órfão por expurgo
antigo conta como *lacuna* (`gaps`), não como quebra.

## Como usar no código

```ts
// 1) Log estruturado — console (JSON) + crm_multi.app_logs, fire-and-forget.
import { logger, logError } from "@/lib/audit/logger";
logger.info("leads", "lead criado", { leadId });
logger.child({ module: "api", requestId }).warn("rate limit", { rota });
logError("api", err, { action: "leads.create" }); // extrai message/stack/code

// 2) Auditoria transacional (entra na MESMA transação da mutação):
import { recordAudit } from "@/lib/audit/store";
await db.transaction(async (tx) => {
  await tx.update(...);
  await recordAudit({ action: "leads.updated", entityType: "lead", entityId, before, after }, tx);
});

// 3) Auditoria tolerante a falha (server actions / fluxos best-effort):
import { auditCurrentUserAction, auditBestEffort } from "@/lib/audit/context";
await auditCurrentUserAction(me, { action: "users.updated", entityType: "user", entityId, before, after });

// 4) Em rotas: contexto (request-id/IP/ator) via contextFromRequest/actorFromRequest.
```

Segredos são redigidos antes de gravar (`domain.redactValue`): chaves com
`password|secret|token|authorization|api_key|cookie|credential|*_hash` viram
`[REDACTED]`; há truncamento de textos/profundidade e proteção contra ciclos.

## API (`/api/admin/audit/*`, somente `admin`)

| Rota | Descrição |
| --- | --- |
| `GET /events` | Lista paginada (`q`, `company_id`, `actor_id`, `action`, `category`, `entity_*`, `source`, `request_id`, `from`, `to`, `page`, `limit`) |
| `GET /events/:id` | Detalhe com diff antes/depois |
| `POST /events` | Ingestão programática de um evento |
| `GET /logs` | Logs (`level`, `module`, `q`, `request_id`, `user_id`, datas) |
| `GET /stats?days=7` | Totais, distribuições, top atores/ações/módulos, anomalias e integridade da cadeia |
| `GET /verify?limit=500` | Verificação da hash-chain |
| `GET /export?kind=events\|logs&format=csv\|json` | Download (máx. 10k linhas); a exportação é auditada (`audit.exported`) |
| `GET/PUT /settings` | Configurações efetivas/atualização (auditado) |
| `POST /purge` | Expurgo por retenção (registra `audit.purged`) |

Escopo: admin restrito a uma empresa só lê a dela; admin global lê tudo
(`company_id` vazio na API = todas; na tela, “Plataforma” = `company_id` nulo).
Mutações do navegador exigem Origin do mesmo host (CSRF), como em `/api/admin/apps`.

## Anomalias

Limiares (`domain.ANOMALY_THRESHOLDS`, última hora): falhas de login por IP/conta ≥ 10,
exclusões ≥ 50, exportações por ator ≥ 5, logs de erro ≥ 100. Aparecem na aba
*Estatísticas & configurações* e em `GET /stats`.

## Retenção e variáveis de ambiente

Retenção por empresa/plataforma em `audit_settings` (tela) ou, como padrão do código,
via `AUDIT_RETENTION_DAYS_AUDIT=365` / `AUDIT_RETENTION_DAYS_LOGS=90`.
Expurgo: tela (aba Estatísticas), `POST /purge` ou cron com `npm run audit:purge`
este último não registra o evento `audit.purged` na trilha — prefira a API/tela em produção.

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `AUDIT_ENABLED` | `true` | `false` desliga gravação de auditoria e logs no banco |
| `AUDIT_LOG_LEVEL` | `info` (prod) / `debug` (dev) | Nível mínimo emitido/persistido |
| `AUDIT_RETENTION_DAYS_AUDIT` | `365` | fallback de retenção da trilha |
| `AUDIT_RETENTION_DAYS_LOGS` | `90` | fallback de retenção dos logs |

## Testes

`src/lib/audit/__tests__/domain.test.ts` cobre níveis, redação, diff, hash-chain,
CSV e anomalias. Rode `npm test` (Vitest).
