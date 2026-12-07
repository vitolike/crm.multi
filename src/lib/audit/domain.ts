import { createHash } from "node:crypto";
import type { AuditActorType, AuditSource, LogLevel } from "@/db/schema";

/**
 * Regras puras do módulo de Auditoria & Logs (sem banco): níveis de log,
 * redação de segredos, diff antes/depois, hash-chain anti-adulteração,
 * CSV de exportação e detecção de anomalias. O store (store.ts) persiste;
 * logger.ts/context.ts/http.ts usam estas constantes.
 */

export const LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error", "fatal"];

export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  fatal: 50,
};

export const LOG_LEVEL_LABELS: Record<LogLevel, string> = {
  debug: "Debug",
  info: "Info",
  warn: "Aviso",
  error: "Erro",
  fatal: "Crítico",
};

export const isLogLevel = (value: unknown): value is LogLevel =>
  typeof value === "string" && (LOG_LEVELS as string[]).includes(value);

/** Lê um nível de log de string/env; cai para o fallback quando inválido. */
export function parseLogLevel(value: string | null | undefined, fallback: LogLevel = "info"): LogLevel {
  if (!value) return fallback;
  const v = value.trim().toLowerCase();
  if (v === "warning") return "warn";
  return isLogLevel(v) ? v : fallback;
}

/** true quando `level` deve ser emitido dado o nível mínimo configurado. */
export function levelAtLeast(level: LogLevel, minLevel: LogLevel): boolean {
  return LOG_LEVEL_ORDER[level] >= LOG_LEVEL_ORDER[minLevel];
}

export const ACTOR_TYPE_LABELS: Record<AuditActorType, string> = {
  user: "Usuário",
  api_key: "Chave de API",
  system: "Sistema",
  webhook: "Webhook",
  anonymous: "Anônimo",
};

export const SOURCE_LABELS: Record<AuditSource, string> = {
  ui: "Painel web",
  api: "API",
  webhook: "Webhook",
  cron: "Agendador",
  system: "Sistema",
  script: "Script",
};

/** Categorias conhecidas (ação textural livre; a categoria é derivada do prefixo). */
export const AUDIT_CATEGORY_LABELS: Record<string, string> = {
  auth: "Autenticação",
  users: "Usuários",
  leads: "Leads",
  campaigns: "Campanhas",
  chat: "Chat",
  cx: "CX",
  igaming: "iGaming",
  integrations: "Integrações",
  admin: "Administração",
  apps: "Aplicações",
  audit: "Auditoria",
  exports: "Exportações",
  imports: "Importações",
  system: "Sistema",
  general: "Geral",
};

export const categoryLabel = (category: string): string =>
  AUDIT_CATEGORY_LABELS[category] ?? category;

/** Prefixo da ação → categoria ("leads.updated" → "leads"). */
const ACTION_PREFIX_CATEGORY: Record<string, string> = {
  auth: "auth",
  login: "auth",
  user: "users",
  users: "users",
  lead: "leads",
  leads: "leads",
  campaign: "campaigns",
  campaigns: "campaigns",
  chat: "chat",
  cx: "cx",
  igaming: "igaming",
  ig: "igaming",
  integration: "integrations",
  integrations: "integrations",
  app: "apps",
  apps: "apps",
  audit: "audit",
  export: "exports",
  exports: "exports",
  import: "imports",
  imports: "imports",
  system: "system",
};

export function inferCategory(action: string): string {
  const prefix = action.trim().toLowerCase().split(/[._]/)[0];
  return ACTION_PREFIX_CATEGORY[prefix] ?? (prefix || "general");
}

/** "leads.updated" → "leads updated" (resumo legível quando nenhum é informado). */
export function humanizeAction(action: string): string {
  return action.trim().replace(/[._]+/g, " ").trim() || "evento";
}

/* ------------------------------------------------------------- redação */

/**
 * Chaves cujo VALOR nunca é persistido (substituído por "[REDACTED]"):
 * senhas, segredos, tokens, autorizações, chaves de API, cookies e hashes.
 */
export const SENSITIVE_KEY_RE =
  /(password|passwd|pwd|secret|token|authorization|api[_-]?key|apikey|cookie|credential|private[_-]?key|_hash$|^hash$|session[_-]?secret)/i;

export const REDACTED = "[REDACTED]";
export const MAX_REDACT_DEPTH = 6;
export const MAX_REDACT_ARRAY = 100;
export const MAX_STRING_LENGTH = 2_000;

function truncateString(value: string): string {
  if (value.length <= MAX_STRING_LENGTH) return value;
  return `${value.slice(0, MAX_STRING_LENGTH)}…[truncado, ${value.length} caracteres]`;
}

/** Trunca um texto em `max` caracteres (com marcador quando cortado). */
export function truncateText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/**
 * Redige segredos em profundidade (objetos/arrays), trunca textos longos e
 * limita profundidade/itens — o resultado é sempre JSON-serializável e seguro
 * para gravar em `detail`, `before`, `after` e `meta`. Nunca lança.
 */
export function redactValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") return truncateString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return truncateString(String(value));

  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_REDACT_DEPTH) return "[Profundidade máxima]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_REDACT_ARRAY).map((item) => redactValue(item, depth + 1, seen));
      if (value.length > MAX_REDACT_ARRAY) items.push(`[+${value.length - MAX_REDACT_ARRAY} itens]`);
      return items;
    }
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? REDACTED : redactValue(val, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Redige um registro ({} quando ausente/inválido); preserva null quando null. */
export function redactRecord(
  value: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  return redactValue(value) as Record<string, unknown>;
}

export function redactDetail(value: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return redactRecord(value) ?? {};
}

/* -------------------------------------------------------- diff / resumo */

export interface AuditFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

/** Igualdade profunda estável para JSON (ordem de chaves irrelevante). */
export function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => jsonValuesEqual(item, b[i]))
    );
  }
  if (typeof a === "object") {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj).sort();
    const bKeys = Object.keys(bObj).sort();
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key, i) => key === bKeys[i] && jsonValuesEqual(aObj[key], bObj[key]))
    );
  }
  return false;
}

/** Diff campo a campo entre dois estados (apenas campos alterados, redigidos). */
export function diffAuditValues(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): AuditFieldChange[] {
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return fields
    .filter((field) => !jsonValuesEqual(a[field], b[field]))
    .map((field) =>
      SENSITIVE_KEY_RE.test(field)
        ? { field, before: REDACTED, after: REDACTED }
        : {
            field,
            before: redactValue(a[field] ?? null),
            after: redactValue(b[field] ?? null),
          },
    );
}

export function summarizeChanges(changes: AuditFieldChange[]): string {
  if (changes.length === 0) return "sem alterações";
  return changes.map((c) => c.field).join(", ");
}

/** Extrai mensagem/stack de um erro desconhecido para o log estruturado. */
export function describeError(err: unknown): { error: string; stack?: string; code?: string } {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return {
      error: err.message,
      ...(err.stack ? { stack: truncateString(err.stack) } : {}),
      ...(typeof code === "string" ? { code } : {}),
    };
  }
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    const pg = rec.cause && typeof rec.cause === "object" ? (rec.cause as Record<string, unknown>) : null;
    const code = pg?.code ?? rec.code;
    return {
      error: typeof rec.message === "string" ? rec.message : truncateString(JSON.stringify(redactValue(rec))),
      ...(typeof code === "string" ? { code } : {}),
    };
  }
  return { error: truncateString(String(err)) };
}

/* --------------------------------------------------------- hash-chain */

/** Payload canônico hasheado por evento (campos estáveis, já redigidos). */
export interface AuditHashPayload {
  companyId: string | null;
  actorType: string;
  actorId: string | null;
  action: string;
  category: string;
  entityType: string;
  entityId: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  detail: Record<string, unknown>;
  source: string;
  requestId: string | null;
}

export function auditHashPayload(input: {
  companyId?: string | null;
  actorType: string;
  actorId?: string | null;
  action: string;
  category?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  summary?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  detail?: Record<string, unknown> | null;
  source?: string | null;
  requestId?: string | null;
}): AuditHashPayload {
  return {
    companyId: input.companyId ?? null,
    actorType: input.actorType,
    actorId: input.actorId ?? null,
    action: input.action,
    category: input.category ?? inferCategory(input.action),
    entityType: input.entityType ?? "",
    entityId: input.entityId ?? "",
    summary: input.summary ?? "",
    before: redactRecord(input.before ?? null),
    after: redactRecord(input.after ?? null),
    detail: redactDetail(input.detail ?? {}),
    source: input.source ?? "system",
    requestId: input.requestId ?? null,
  };
}

/** JSON com chaves ordenadas recursivamente (estável entre gravação e verificação). */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** sha256(prevHash + payload canônico) em hex — elo da cadeia de auditoria. */
export function computeEventHash(prevHash: string | null, payload: AuditHashPayload): string {
  return createHash("sha256").update(`${prevHash ?? ""}\n${canonicalJson(payload)}`, "utf8").digest("hex");
}

export const shortHash = (hash: string | null | undefined): string =>
  hash ? `${hash.slice(0, 10)}…` : "—";

/* -------------------------------------------------------------- CSV */

export const AUDIT_EXPORT_COLUMNS = [
  "id",
  "created_at",
  "company_id",
  "actor_type",
  "actor_id",
  "actor_label",
  "actor_role",
  "action",
  "category",
  "entity_type",
  "entity_id",
  "summary",
  "source",
  "ip",
  "request_id",
  "hash",
] as const;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serializa linhas (registros) em CSV com cabeçalho fixo da exportação. */
export function recordsToCsv(
  rows: Record<string, unknown>[],
  columns: readonly string[] = AUDIT_EXPORT_COLUMNS,
): string {
  const lines = [columns.join(",")];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/* ---------------------------------------------------------- anomalias */

export const ANOMALY_THRESHOLDS = {
  failedLoginsByIp: 10,
  failedLoginsByActor: 10,
  deletionsPerHour: 50,
  exportsPerActorPerHour: 5,
  errorLogsPerHour: 100,
} as const;

export interface AnomalyCounter {
  key: string;
  count: number;
}

export interface AuditAnomaly {
  kind: "failed_logins_ip" | "failed_logins_actor" | "deletions_burst" | "exports_burst" | "error_logs_burst";
  severity: "warn" | "critical";
  title: string;
  detail: string;
  count: number;
  key: string | null;
}

export interface AnomalyInputs {
  failedLoginsByIp: AnomalyCounter[];
  failedLoginsByActor: AnomalyCounter[];
  deletionsLastHour: number;
  exportsByActorLastHour: AnomalyCounter[];
  errorLogsLastHour: number;
}

/** Classifica contadores recentes em anomalias acionáveis (puro/testável). */
export function detectAnomalies(input: AnomalyInputs): AuditAnomaly[] {
  const out: AuditAnomaly[] = [];
  const t = ANOMALY_THRESHOLDS;

  for (const c of input.failedLoginsByIp) {
    if (c.count >= t.failedLoginsByIp) {
      out.push({
        kind: "failed_logins_ip",
        severity: c.count >= t.failedLoginsByIp * 3 ? "critical" : "warn",
        title: "Falhas de login concentradas por IP",
        detail: `IP ${c.key} com ${c.count} tentativas inválidas na última hora.`,
        count: c.count,
        key: c.key,
      });
    }
  }
  for (const c of input.failedLoginsByActor) {
    if (c.count >= t.failedLoginsByActor) {
      out.push({
        kind: "failed_logins_actor",
        severity: "warn",
        title: "Falhas de login por conta",
        detail: `Conta ${c.key} com ${c.count} tentativas inválidas na última hora.`,
        count: c.count,
        key: c.key,
      });
    }
  }
  if (input.deletionsLastHour >= t.deletionsPerHour) {
    out.push({
      kind: "deletions_burst",
      severity: "critical",
      title: "Volume alto de exclusões",
      detail: `${input.deletionsLastHour} exclusões na última hora (limite ${t.deletionsPerHour}).`,
      count: input.deletionsLastHour,
      key: null,
    });
  }
  for (const c of input.exportsByActorLastHour) {
    if (c.count >= t.exportsPerActorPerHour) {
      out.push({
        kind: "exports_burst",
        severity: "warn",
        title: "Exportações repetidas",
        detail: `${c.key} exportou ${c.count} vezes na última hora (limite ${t.exportsPerActorPerHour}).`,
        count: c.count,
        key: c.key,
      });
    }
  }
  if (input.errorLogsLastHour >= t.errorLogsPerHour) {
    out.push({
      kind: "error_logs_burst",
      severity: "critical",
      title: "Pico de erros na aplicação",
      detail: `${input.errorLogsLastHour} logs de erro na última hora (limite ${t.errorLogsPerHour}).`,
      count: input.errorLogsLastHour,
      key: null,
    });
  }
  return out.sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === "critical" ? -1 : 1));
}
