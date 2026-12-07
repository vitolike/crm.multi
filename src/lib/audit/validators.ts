import { z } from "zod";
import { AUDIT_ACTOR_TYPES, AUDIT_SOURCES, LOG_LEVELS } from "@/db/schema";

/**
 * Schemas Zod do módulo de Auditoria & Logs (API /api/admin/audit/*).
 * Query params chegam como strings; `z.coerce` normaliza página/limite/datas.
 */

const uuid = z.string().uuid("Identificador inválido.");
/** Query param de empresa: "" (formulário vazio) vira undefined; resto exige UUID. */
const optionalUuid = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().uuid("Empresa inválida.").optional(),
);

const dateParam = z.coerce
  .date()
  .refine((d) => !Number.isNaN(d.getTime()), "Data inválida.")
  .optional();

const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
};

/** GET /api/admin/audit/events — filtros opcionais (empresa nula = plataforma). */
export const auditEventListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  company_id: optionalUuid,
  actor_id: z.string().trim().max(200).optional(),
  actor_type: z.enum(AUDIT_ACTOR_TYPES).optional(),
  action: z.string().trim().max(120).optional(),
  category: z.string().trim().max(60).optional(),
  entity_type: z.string().trim().max(120).optional(),
  entity_id: z.string().trim().max(200).optional(),
  source: z.enum(AUDIT_SOURCES).optional(),
  request_id: z.string().trim().max(120).optional(),
  from: dateParam,
  to: dateParam,
  ...pagination,
});

export type AuditEventListQuery = z.infer<typeof auditEventListQuerySchema>;

/** GET /api/admin/audit/logs */
export const appLogListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  company_id: optionalUuid,
  level: z.enum(LOG_LEVELS).optional(),
  module: z.string().trim().max(120).optional(),
  request_id: z.string().trim().max(120).optional(),
  user_id: z.string().trim().max(200).optional(),
  from: dateParam,
  to: dateParam,
  ...pagination,
});

export type AppLogListQuery = z.infer<typeof appLogListQuerySchema>;

/** GET /api/admin/audit/stats */
export const auditStatsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  company_id: optionalUuid,
});

export type AuditStatsQuery = z.infer<typeof auditStatsQuerySchema>;

/** GET /api/admin/audit/export */
export const auditExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]).default("csv"),
    kind: z.enum(["events", "logs"]).default("events"),
    company_id: optionalUuid,
    category: z.string().trim().max(60).optional(),
    action: z.string().trim().max(120).optional(),
    level: z.enum(LOG_LEVELS).optional(),
    module: z.string().trim().max(120).optional(),
    from: dateParam,
    to: dateParam,
    limit: z.coerce.number().int().min(1).max(10_000).default(1_000),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "`from` deve ser anterior a `to`." });

export type AuditExportQuery = z.infer<typeof auditExportQuerySchema>;

/** POST /api/admin/audit/events — ingestão programática de um evento. */
export const auditEventCreateSchema = z.object({
  action: z.string().trim().min(3).max(120),
  category: z.string().trim().max(60).optional(),
  company_id: uuid.nullable().optional(),
  actor_type: z.enum(AUDIT_ACTOR_TYPES).optional(),
  actor_id: z.string().trim().max(200).nullable().optional(),
  actor_label: z.string().trim().max(200).nullable().optional(),
  summary: z.string().trim().max(500).optional(),
  entity_type: z.string().trim().max(120).optional(),
  entity_id: z.string().trim().max(200).optional(),
  before: z.record(z.unknown()).nullable().optional(),
  after: z.record(z.unknown()).nullable().optional(),
  detail: z.record(z.unknown()).optional(),
});

export type AuditEventCreateInput = z.infer<typeof auditEventCreateSchema>;

/** PUT /api/admin/audit/settings + server action da tela. */
export const auditSettingsSchema = z.object({
  company_id: uuid.nullable().optional(),
  enabled: z.coerce.boolean().optional(),
  min_level: z.enum(LOG_LEVELS).optional(),
  retention_days_audit: z.coerce.number().int().min(30).max(3650).optional(),
  retention_days_logs: z.coerce.number().int().min(7).max(3650).optional(),
});

export type AuditSettingsInput = z.infer<typeof auditSettingsSchema>;

/** POST /api/admin/audit/purge — expurgo por retenção (padrão: tabela de settings). */
export const auditPurgeSchema = z.object({
  company_id: uuid.nullable().optional(),
  older_than_days: z.coerce.number().int().min(1).max(3650).optional(),
});

export type AuditPurgeInput = z.infer<typeof auditPurgeSchema>;
