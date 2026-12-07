import { and, count, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import {
  appLogs,
  auditEvents,
  auditSettings,
  type AuditActorType,
  type AuditEventRow,
  type AuditSettingsRow,
  type AuditSource,
  type AppLogRow,
  type LogLevel,
} from "@/db/schema";
import { AppError, notFound } from "@/lib/errors";
import {
  auditHashPayload,
  computeEventHash,
  detectAnomalies,
  diffAuditValues,
  humanizeAction,
  inferCategory,
  parseLogLevel,
  redactDetail,
  redactRecord,
  truncateText,
  type AuditAnomaly,
} from "./domain";
import type {
  AppLogListQuery,
  AuditEventListQuery,
  AuditPurgeInput,
  AuditSettingsInput,
} from "./validators";

/**
 * Persistência do módulo de Auditoria & Logs.
 *
 * - `recordAudit` grava em `audit_events` encadeando hashes (sha256) sob um
 *   advisory lock transacional — aceita um executor externo para a auditoria
 *   entrar na MESMA transação da mutação (ex.: admin-apps) ou abre a sua.
 * - `audit_events` é append-only: nada aqui faz UPDATE; DELETE só no expurgo
 *   por retenção (`purgeExpired`), que registra o próprio expurgo ao final.
 * - Escopo multi-empresa: quando o ator está restrito a uma empresa, todas as
 *   leituras são forçadas para ela (filtros do cliente não escalam o escopo).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID_RE.test(v);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type AuditExecutor = typeof db | Tx;

/** Chave do advisory lock que serializa a escrita da hash-chain. */
const CHAIN_LOCK_KEY = 727_271;

export interface AuditActor {
  type: AuditActorType;
  id?: string | null;
  label?: string | null;
  role?: string | null;
}

export const systemActor: AuditActor = { type: "system", id: "system", label: "Sistema" };

export interface RecordAuditInput {
  action: string;
  actor?: AuditActor;
  category?: string;
  companyId?: string | null;
  entityType?: string;
  entityId?: string;
  summary?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  detail?: Record<string, unknown>;
  source?: AuditSource;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

/* ---------------------------------------------------------- settings */

export const DEFAULT_AUDIT_SETTINGS = {
  enabled: true,
  minLevel: "info" as LogLevel,
  retentionDaysAudit: 365,
  retentionDaysLogs: 90,
};

const settingsCache = new Map<string, { at: number; row: AuditSettingsRow | null }>();
const SETTINGS_TTL_MS = 30_000;

async function findSettingsRow(companyId: string | null): Promise<AuditSettingsRow | null> {
  const [row] = await db
    .select()
    .from(auditSettings)
    .where(companyId ? eq(auditSettings.companyId, companyId) : isNull(auditSettings.companyId))
    .limit(1);
  return row ?? null;
}

/** Settings efetivos: linha da empresa > linha da plataforma > padrões do código. */
export async function getEffectiveSettings(companyId?: string | null) {
  const key = companyId ?? "__platform__";
  const cached = settingsCache.get(key);
  if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) {
    const row = cached.row;
    return row
      ? settingsRowToSettings(row)
      : { ...DEFAULT_AUDIT_SETTINGS, companyId: companyId ?? null };
  }
  let row: AuditSettingsRow | null = null;
  try {
    row = companyId ? (await findSettingsRow(companyId)) ?? (await findSettingsRow(null)) : await findSettingsRow(null);
  } catch {
    row = null; // banco indisponível: padrões (nunca bloquear a aplicação)
  }
  settingsCache.set(key, { at: Date.now(), row });
  return row
    ? settingsRowToSettings(row)
    : { ...DEFAULT_AUDIT_SETTINGS, companyId: companyId ?? null };
}

function settingsRowToSettings(row: AuditSettingsRow) {
  return {
    companyId: row.companyId,
    enabled: row.enabled,
    minLevel: row.minLevel,
    retentionDaysAudit: row.retentionDaysAudit,
    retentionDaysLogs: row.retentionDaysLogs,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export async function isAuditEnabled(companyId?: string | null): Promise<boolean> {
  if (process.env.AUDIT_ENABLED === "false") return false;
  const settings = await getEffectiveSettings(companyId);
  return settings.enabled;
}

export function auditSettingsToApi(row: AuditSettingsRow | ReturnType<typeof settingsRowToSettings>) {
  const r = row as AuditSettingsRow;
  return {
    id: r.id ?? null,
    company_id: r.companyId ?? null,
    enabled: r.enabled,
    min_level: r.minLevel,
    retention_days_audit: r.retentionDaysAudit,
    retention_days_logs: r.retentionDaysLogs,
    updated_by: r.updatedBy ?? null,
    updated_at: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  };
}

export async function updateAuditSettings(input: AuditSettingsInput, updatedBy: string | null) {
  const companyId = input.company_id ?? null;
  const current = await getEffectiveSettings(companyId);
  const next = {
    enabled: input.enabled ?? current.enabled,
    minLevel: input.min_level ?? current.minLevel,
    retentionDaysAudit: input.retention_days_audit ?? current.retentionDaysAudit,
    retentionDaysLogs: input.retention_days_logs ?? current.retentionDaysLogs,
  };
  const existing = await findSettingsRow(companyId);
  let row: AuditSettingsRow;
  if (existing) {
    const [updated] = await db
      .update(auditSettings)
      .set({ ...next, updatedBy, updatedAt: new Date() })
      .where(eq(auditSettings.id, existing.id))
      .returning();
    row = updated ?? existing;
  } else {
    const [inserted] = await db
      .insert(auditSettings)
      .values({ companyId, ...next, updatedBy })
      .returning();
    if (!inserted) throw new AppError(422, "unprocessable_entity", "Não foi possível salvar as configurações.");
    row = inserted;
  }
  settingsCache.delete(companyId ?? "__platform__");
  return auditSettingsToApi(row);
}

/* ------------------------------------------------------------- escrita */

async function insertAuditEvent(exec: AuditExecutor, input: RecordAuditInput): Promise<AuditEventRow> {
  await exec.execute(sql`SELECT pg_advisory_xact_lock(${CHAIN_LOCK_KEY})`);
  const [last] = await exec
    .select({ hash: auditEvents.hash })
    .from(auditEvents)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1);
  const prevHash = last?.hash ?? null;

  const actor = input.actor ?? systemActor;
  const payload = auditHashPayload({
    companyId: input.companyId ?? null,
    actorType: actor.type,
    actorId: actor.id ?? null,
    action: input.action,
    category: input.category ?? inferCategory(input.action),
    entityType: input.entityType ?? "",
    entityId: input.entityId ?? "",
    summary: input.summary?.trim() ? truncateText(input.summary.trim(), 500) : humanizeAction(input.action),
    before: input.before ?? null,
    after: input.after ?? null,
    detail: input.detail ?? {},
    source: input.source ?? "system",
    requestId: input.requestId ?? null,
  });
  const hash = computeEventHash(prevHash, payload);

  const [row] = await exec
    .insert(auditEvents)
    .values({
      companyId: payload.companyId,
      actorType: payload.actorType as AuditActorType,
      actorId: payload.actorId,
      actorLabel: actor.label ?? null,
      actorRole: actor.role ?? null,
      action: payload.action,
      category: payload.category,
      entityType: payload.entityType,
      entityId: payload.entityId,
      summary: payload.summary,
      before: payload.before,
      after: payload.after,
      detail: payload.detail,
      source: payload.source as AuditSource,
      ip: input.ip ?? null,
      userAgent: input.userAgent ? truncateText(input.userAgent, 512) : null,
      requestId: payload.requestId,
      prevHash,
      hash,
    })
    .returning();
  if (!row) throw new AppError(500, "audit_write_failed", "Não foi possível gravar o evento de auditoria.");
  return row;
}

/**
 * Grava um evento de auditoria (redigido + encadeado). Sem executor, abre
 * transação própria; com executor (tx do chamador), participa dela.
 * Respeita o kill-switch `AUDIT_ENABLED=false` e `audit_settings.enabled`
 * apenas quando abre a própria transação (trilha transacional é obrigatória).
 */
export async function recordAudit(
  input: RecordAuditInput,
  executor?: AuditExecutor,
): Promise<AuditEventRow | null> {
  if (!executor) {
    if (!(await isAuditEnabled(input.companyId ?? null))) return null;
    return db.transaction(async (tx) => insertAuditEvent(tx, input));
  }
  return insertAuditEvent(executor, input);
}

export interface WriteAppLogInput {
  level: LogLevel;
  module: string;
  message: string;
  meta?: Record<string, unknown>;
  error?: string | null;
  stack?: string | null;
  companyId?: string | null;
  userId?: string | null;
  requestId?: string | null;
}

/** Persiste uma linha de log (usado pelo logger; nunca deve derrubar o chamador). */
export async function writeAppLog(input: WriteAppLogInput): Promise<void> {
  await db.insert(appLogs).values({
    level: input.level,
    module: truncateText(input.module || "app", 120),
    message: truncateText(input.message, 4_000),
    meta: redactDetail(input.meta ?? {}),
    error: input.error ? truncateText(input.error, 4_000) : null,
    stack: input.stack ? truncateText(input.stack, 8_000) : null,
    companyId: input.companyId && isUuid(input.companyId) ? input.companyId : null,
    userId: input.userId ?? null,
    requestId: input.requestId ?? null,
    env: process.env.NODE_ENV ?? "",
  });
}

/* -------------------------------------------------------------- leitura */

export function auditEventToApi(row: AuditEventRow) {
  const before = redactRecord(row.before ?? null);
  const after = redactRecord(row.after ?? null);
  return {
    id: row.id,
    company_id: row.companyId,
    actor_type: row.actorType,
    actor_id: row.actorId,
    actor_label: row.actorLabel,
    actor_role: row.actorRole,
    action: row.action,
    category: row.category,
    entity_type: row.entityType,
    entity_id: row.entityId,
    summary: row.summary,
    before,
    after,
    changes: diffAuditValues(before, after),
    detail: redactDetail(row.detail ?? {}),
    source: row.source,
    ip: row.ip,
    user_agent: row.userAgent,
    request_id: row.requestId,
    prev_hash: row.prevHash,
    hash: row.hash,
    created_at: row.createdAt.toISOString(),
  };
}

export type AuditEventApi = ReturnType<typeof auditEventToApi>;

export function appLogToApi(row: AppLogRow) {
  return {
    id: row.id,
    level: row.level,
    module: row.module,
    message: row.message,
    meta: redactDetail(row.meta ?? {}),
    error: row.error,
    stack: row.stack,
    company_id: row.companyId,
    user_id: row.userId,
    request_id: row.requestId,
    env: row.env,
    created_at: row.createdAt.toISOString(),
  };
}

export type AppLogApi = ReturnType<typeof appLogToApi>;

/**
 * Escopo de leitura forçado: usuário restrito a uma empresa só lê a dela.
 * `scopeCompanyId === undefined` = sem restrição (admin de plataforma).
 */
export type ScopeCompanyId = string | null | undefined;

function companyCondition(column: AnyPgColumn, scope: ScopeCompanyId, requested?: string) {
  if (scope !== undefined) return scope === null ? isNull(column) : eq(column, scope);
  if (requested === "") return isNull(column);
  if (requested) return eq(column, requested);
  return undefined;
}

export async function listAuditEvents(query: AuditEventListQuery, scopeCompanyId?: ScopeCompanyId) {
  const conditions = [];
  const company = companyCondition(auditEvents.companyId, scopeCompanyId, query.company_id);
  if (company) conditions.push(company);
  if (query.actor_id) conditions.push(eq(auditEvents.actorId, query.actor_id));
  if (query.actor_type) conditions.push(eq(auditEvents.actorType, query.actor_type));
  if (query.action) conditions.push(eq(auditEvents.action, query.action));
  if (query.category) conditions.push(eq(auditEvents.category, query.category));
  if (query.entity_type) conditions.push(eq(auditEvents.entityType, query.entity_type));
  if (query.entity_id) conditions.push(eq(auditEvents.entityId, query.entity_id));
  if (query.source) conditions.push(eq(auditEvents.source, query.source));
  if (query.request_id) conditions.push(eq(auditEvents.requestId, query.request_id));
  if (query.from) conditions.push(gte(auditEvents.createdAt, query.from));
  if (query.to) conditions.push(lte(auditEvents.createdAt, query.to));
  if (query.q) {
    const pattern = `%${query.q}%`;
    conditions.push(
      or(
        ilike(auditEvents.summary, pattern),
        ilike(auditEvents.action, pattern),
        ilike(auditEvents.actorLabel, pattern),
        ilike(auditEvents.entityId, pattern),
      ),
    );
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [totalRow] = await db.select({ value: count() }).from(auditEvents).where(where);
  const total = totalRow?.value ?? 0;
  const rows = await db
    .select()
    .from(auditEvents)
    .where(where)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit);

  return {
    items: rows.map(auditEventToApi),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getAuditEvent(id: string, scopeCompanyId?: ScopeCompanyId): Promise<AuditEventRow> {
  if (!isUuid(id)) throw notFound("Evento de auditoria");
  const [row] = await db.select().from(auditEvents).where(eq(auditEvents.id, id)).limit(1);
  if (!row) throw notFound("Evento de auditoria");
  if (scopeCompanyId !== undefined && row.companyId !== scopeCompanyId) throw notFound("Evento de auditoria");
  return row;
}

export async function listAppLogs(query: AppLogListQuery, scopeCompanyId?: ScopeCompanyId) {
  const conditions = [];
  const company = companyCondition(appLogs.companyId, scopeCompanyId, query.company_id);
  if (company) conditions.push(company);
  if (query.level) conditions.push(eq(appLogs.level, query.level));
  if (query.module) conditions.push(eq(appLogs.module, query.module));
  if (query.request_id) conditions.push(eq(appLogs.requestId, query.request_id));
  if (query.user_id) conditions.push(eq(appLogs.userId, query.user_id));
  if (query.from) conditions.push(gte(appLogs.createdAt, query.from));
  if (query.to) conditions.push(lte(appLogs.createdAt, query.to));
  if (query.q) {
    const pattern = `%${query.q}%`;
    conditions.push(or(ilike(appLogs.message, pattern), ilike(appLogs.module, pattern)));
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [totalRow] = await db.select({ value: count() }).from(appLogs).where(where);
  const total = totalRow?.value ?? 0;
  const rows = await db
    .select()
    .from(appLogs)
    .where(where)
    .orderBy(desc(appLogs.createdAt), desc(appLogs.id))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit);

  return {
    items: rows.map(appLogToApi),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function listAuditEventsForExport(
  filters: { companyId?: string; category?: string; action?: string; from?: Date; to?: Date; limit: number },
  scopeCompanyId?: ScopeCompanyId,
) {
  const conditions = [];
  const company = companyCondition(auditEvents.companyId, scopeCompanyId, filters.companyId);
  if (company) conditions.push(company);
  if (filters.category) conditions.push(eq(auditEvents.category, filters.category));
  if (filters.action) conditions.push(eq(auditEvents.action, filters.action));
  if (filters.from) conditions.push(gte(auditEvents.createdAt, filters.from));
  if (filters.to) conditions.push(lte(auditEvents.createdAt, filters.to));
  const rows = await db
    .select()
    .from(auditEvents)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(filters.limit);
  return rows;
}

export async function listAppLogsForExport(
  filters: { companyId?: string; level?: LogLevel; module?: string; from?: Date; to?: Date; limit: number },
  scopeCompanyId?: ScopeCompanyId,
) {
  const conditions = [];
  const company = companyCondition(appLogs.companyId, scopeCompanyId, filters.companyId);
  if (company) conditions.push(company);
  if (filters.level) conditions.push(eq(appLogs.level, filters.level));
  if (filters.module) conditions.push(eq(appLogs.module, filters.module));
  if (filters.from) conditions.push(gte(appLogs.createdAt, filters.from));
  if (filters.to) conditions.push(lte(appLogs.createdAt, filters.to));
  const rows = await db
    .select()
    .from(appLogs)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(appLogs.createdAt), desc(appLogs.id))
    .limit(filters.limit);
  return rows;
}

/* ------------------------------------------------- verificação da cadeia */

export interface ChainVerification {
  ok: boolean;
  checked: number;
  gaps: number;
  brokenAtId: string | null;
  brokenReason: string | null;
  headHash: string | null;
  headId: string | null;
}

/**
 * Recalcula a hash-chain em ordem cronológica (janela mais recente por padrão).
 * Elo quebrado = hash recalculado difere do gravado, ou `prev_hash` aponta
 * para um evento existente que não é o predecessor imediato. `prev_hash`
 * órfão conta como lacuna de expurgo (gaps), não como adulteração.
 */
export async function verifyHashChain(opts?: { companyId?: string | null; scopeCompanyId?: ScopeCompanyId; limit?: number }): Promise<ChainVerification> {
  const limit = Math.min(opts?.limit ?? 500, 5_000);
  const conditions = [];
  const company = companyCondition(auditEvents.companyId, opts?.scopeCompanyId, opts?.companyId ?? undefined);
  if (company) conditions.push(company);
  const recentDesc = await db
    .select()
    .from(auditEvents)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit);
  const rows = [...recentDesc].reverse();

  let gaps = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as AuditEventRow;
    const payload = auditHashPayload({
      companyId: row.companyId,
      actorType: row.actorType,
      actorId: row.actorId,
      action: row.action,
      category: row.category,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
      before: row.before ?? null,
      after: row.after ?? null,
      detail: row.detail ?? {},
      source: row.source,
      requestId: row.requestId,
    });
    const expected = computeEventHash(row.prevHash, payload);
    if (expected !== row.hash) {
      return { ok: false, checked: i + 1, gaps, brokenAtId: row.id, brokenReason: "hash do evento não confere com o payload gravado", headHash: rows[rows.length - 1]?.hash ?? null, headId: rows[rows.length - 1]?.id ?? null };
    }
    if (i > 0 && row.prevHash !== (rows[i - 1] as AuditEventRow).hash) {
      const [predecessor] = await db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(eq(auditEvents.hash, row.prevHash ?? ""))
        .limit(1);
      if (predecessor) {
        return { ok: false, checked: i + 1, gaps, brokenAtId: row.id, brokenReason: "prev_hash não é o predecessor imediato", headHash: rows[rows.length - 1]?.hash ?? null, headId: rows[rows.length - 1]?.id ?? null };
      }
      gaps += 1;
    }
  }
  const head = rows[rows.length - 1];
  return { ok: true, checked: rows.length, gaps, brokenAtId: null, brokenReason: null, headHash: head?.hash ?? null, headId: head?.id ?? null };
}

/* ---------------------------------------------------------------- stats */

export async function getAuditStats(opts: { days: number; companyId?: string; scopeCompanyId?: ScopeCompanyId }) {
  const days = Math.min(Math.max(opts.days || 7, 1), 90);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const lastHour = new Date(Date.now() - 60 * 60 * 1000);
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const eventCompany = companyCondition(auditEvents.companyId, opts.scopeCompanyId, opts.companyId);
  const logCompany = companyCondition(appLogs.companyId, opts.scopeCompanyId, opts.companyId);
  const evWhere = (extra?: ReturnType<typeof and>) =>
    and(...[eventCompany, gte(auditEvents.createdAt, since), extra].filter(Boolean));
  const evHour = (extra?: ReturnType<typeof and>) =>
    and(...[eventCompany, gte(auditEvents.createdAt, lastHour), extra].filter(Boolean));

  const group = async (table: "events" | "logs", column: string) => {
    const col = table === "events" ? auditEvents.category : appLogs.level;
    void column;
    const base = table === "events" ? auditEvents : appLogs;
    const companyCond = table === "events" ? eventCompany : logCompany;
    const rows = await db
      .select({ key: col, value: count() })
      .from(base)
      .where(and(...[companyCond, gte(table === "events" ? auditEvents.createdAt : appLogs.createdAt, since)].filter(Boolean)))
      .groupBy(col)
      .orderBy(desc(count()))
      .limit(15);
    return rows.map((r) => ({ key: String(r.key), count: Number(r.value) }));
  };

  const [
    [eventsTotal],
    [logsTotal],
    [errors24h],
    [failedLogins24h],
    [logins24h],
    byCategory,
    byLevel,
    byActionRows,
    topActorsRows,
    byModuleRows,
    failedByIp,
    failedByActor,
    deletionsRow,
    exportsByActor,
    errorLogsHourRow,
  ] = await Promise.all([
    db.select({ value: count() }).from(auditEvents).where(evWhere()),
    db.select({ value: count() }).from(appLogs).where(and(...[logCompany, gte(appLogs.createdAt, since)].filter(Boolean))),
    db.select({ value: count() }).from(appLogs).where(and(...[logCompany, gte(appLogs.createdAt, last24h), inArray(appLogs.level, ["error", "fatal"])].filter(Boolean))),
    db.select({ value: count() }).from(auditEvents).where(and(...[eventCompany, gte(auditEvents.createdAt, last24h), eq(auditEvents.action, "auth.login_failed")].filter(Boolean))),
    db.select({ value: count() }).from(auditEvents).where(and(...[eventCompany, gte(auditEvents.createdAt, last24h), eq(auditEvents.action, "auth.login")].filter(Boolean))),
    group("events", "category"),
    group("logs", "level"),
    db
      .select({ key: auditEvents.action, value: count() })
      .from(auditEvents)
      .where(evWhere())
      .groupBy(auditEvents.action)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ id: auditEvents.actorId, label: auditEvents.actorLabel, value: count() })
      .from(auditEvents)
      .where(and(...[eventCompany, gte(auditEvents.createdAt, since), sql`${auditEvents.actorId} IS NOT NULL`].filter(Boolean)))
      .groupBy(auditEvents.actorId, auditEvents.actorLabel)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ key: appLogs.module, value: count() })
      .from(appLogs)
      .where(and(...[logCompany, gte(appLogs.createdAt, since)].filter(Boolean)))
      .groupBy(appLogs.module)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ key: auditEvents.ip, value: count() })
      .from(auditEvents)
      .where(evHour(eq(auditEvents.action, "auth.login_failed")))
      .groupBy(auditEvents.ip)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ key: auditEvents.actorLabel, value: count() })
      .from(auditEvents)
      .where(evHour(eq(auditEvents.action, "auth.login_failed")))
      .groupBy(auditEvents.actorLabel)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ value: count() })
      .from(auditEvents)
      .where(evHour(ilike(auditEvents.action, "%deleted%"))),
    db
      .select({ key: auditEvents.actorLabel, value: count() })
      .from(auditEvents)
      .where(evHour(eq(auditEvents.action, "audit.exported")))
      .groupBy(auditEvents.actorLabel)
      .orderBy(desc(count()))
      .limit(10),
    db
      .select({ value: count() })
      .from(appLogs)
      .where(and(...[logCompany, gte(appLogs.createdAt, lastHour), inArray(appLogs.level, ["error", "fatal"])].filter(Boolean))),
  ]);

  const anomalies: AuditAnomaly[] = detectAnomalies({
    failedLoginsByIp: failedByIp.filter((r) => r.key).map((r) => ({ key: String(r.key), count: Number(r.value) })),
    failedLoginsByActor: failedByActor.filter((r) => r.key).map((r) => ({ key: String(r.key), count: Number(r.value) })),
    deletionsLastHour: Number(deletionsRow?.[0]?.value ?? 0),
    exportsByActorLastHour: exportsByActor.filter((r) => r.key).map((r) => ({ key: String(r.key), count: Number(r.value) })),
    errorLogsLastHour: Number(errorLogsHourRow?.[0]?.value ?? 0),
  });

  const chain = await verifyHashChain({ companyId: opts.companyId, scopeCompanyId: opts.scopeCompanyId, limit: 200 }).catch(() => null);

  return {
    days,
    since: since.toISOString(),
    totals: {
      events: Number(eventsTotal?.value ?? 0),
      logs: Number(logsTotal?.value ?? 0),
      errors_24h: Number(errors24h?.value ?? 0),
      failed_logins_24h: Number(failedLogins24h?.value ?? 0),
      logins_24h: Number(logins24h?.value ?? 0),
    },
    by_category: byCategory,
    by_level: byLevel,
    top_actions: byActionRows.map((r) => ({ key: r.key, count: Number(r.value) })),
    top_actors: topActorsRows.map((r) => ({ actor_id: r.id, actor_label: r.label, count: Number(r.value) })),
    top_modules: byModuleRows.map((r) => ({ key: r.key, count: Number(r.value) })),
    anomalies,
    chain_integrity: chain
      ? { ok: chain.ok, checked: chain.checked, gaps: chain.gaps, head_hash: chain.headHash, broken_at_id: chain.brokenAtId }
      : null,
    min_level_env: parseLogLevel(process.env.AUDIT_LOG_LEVEL, process.env.NODE_ENV === "production" ? "info" : "debug"),
  };
}

/* --------------------------------------------------------------- expurgo */

export interface PurgeResult {
  deletedAuditEvents: number;
  deletedAppLogs: number;
  cutoffAudit: string;
  cutoffLogs: string;
  eventId: string | null;
}

/**
 * Expurgo por retenção: apaga logs/eventos anteriores ao corte (settings da
 * empresa/plataforma ou `older_than_days`) e registra o próprio expurgo como
 * evento (`audit.purged`) — a cadeia dos restantes permanece verificável.
 */
export async function purgeExpired(
  input: AuditPurgeInput & { actor: AuditActor; ip?: string | null; userAgent?: string | null; requestId?: string | null },
): Promise<PurgeResult> {
  const companyId = input.company_id ?? null;
  const settings = await getEffectiveSettings(companyId);
  const now = Date.now();
  const daysAudit = input.older_than_days ?? settings.retentionDaysAudit;
  const daysLogs = input.older_than_days ?? settings.retentionDaysLogs;
  const cutoffAudit = new Date(now - daysAudit * 24 * 60 * 60 * 1000);
  const cutoffLogs = new Date(now - daysLogs * 24 * 60 * 60 * 1000);

  const auditConds = [lte(auditEvents.createdAt, cutoffAudit)];
  const logConds = [lte(appLogs.createdAt, cutoffLogs)];
  if (companyId) {
    auditConds.push(eq(auditEvents.companyId, companyId));
    logConds.push(eq(appLogs.companyId, companyId));
  }

  const deletedLogsRows = await db.delete(appLogs).where(and(...logConds)).returning({ id: appLogs.id });
  const deletedAuditRows = await db.delete(auditEvents).where(and(...auditConds)).returning({ id: auditEvents.id });

  const event = await recordAudit({
    action: "audit.purged",
    actor: input.actor,
    companyId,
    entityType: "audit",
    summary: `Expurgo por retenção: ${deletedAuditRows.length} evento(s) e ${deletedLogsRows.length} log(s) removidos.`,
    detail: {
      deleted_audit_events: deletedAuditRows.length,
      deleted_app_logs: deletedLogsRows.length,
      retention_days_audit: daysAudit,
      retention_days_logs: daysLogs,
      cutoff_audit: cutoffAudit.toISOString(),
      cutoff_logs: cutoffLogs.toISOString(),
    },
    source: "ui",
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    requestId: input.requestId ?? null,
  }).catch(() => null);

  return {
    deletedAuditEvents: deletedAuditRows.length,
    deletedAppLogs: deletedLogsRows.length,
    cutoffAudit: cutoffAudit.toISOString(),
    cutoffLogs: cutoffLogs.toISOString(),
    eventId: event?.id ?? null,
  };
}
