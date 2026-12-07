import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { desc, sql } from "drizzle-orm";

/**
 * Schema isolado `crm_multi` no PostgreSQL existente.
 * Espelha db/migrations/0001_init_crm_multi.sql (fonte da migration aplicada).
 * Todas as tabelas sao qualificadas pelo schema — nada cai em `public`.
 */
export const crmSchema = pgSchema("crm_multi");

export const niches = crmSchema.table("niches", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  color: text("color").notNull().default("#2563eb"),
  stages: jsonb("stages").$type<Stage[]>().notNull().default(sql`'[]'::jsonb`),
  customFields:
    jsonb("custom_fields").$type<CustomField[]>().notNull().default(sql`'[]'::jsonb`),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const companies = crmSchema.table("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  legalName: text("legal_name"),
  domain: text("domain"),
  status: text("status").notNull().default("active"),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const companyNiches = crmSchema.table(
  "company_niches",
  {
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id")
      .notNull()
      .references(() => niches.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.nicheId] })],
);

export const leads = crmSchema.table(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id")
      .notNull()
      .references(() => niches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    document: text("document"),
    cpf: text("cpf"),
    email: text("email"),
    phone: text("phone"),
    status: text("status").notNull().default("novo"),
    source: text("source").notNull().default("manual"),
    score: integer("score").notNull().default(0),
    assignedTo: text("assigned_to"),
    notes: text("notes"),
    // Valores de campos dinamicos vivem em metadata (JSONB c/ indice GIN);
    // a API os expoe como `custom_fields` (metadata sem tags/follow_up_at).
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_leads_company_id").on(t.companyId),
    index("idx_leads_niche_id").on(t.nicheId),
    index("idx_leads_status").on(t.status),
    index("idx_leads_created_at").on(t.createdAt),
    // Migration 0008: composto substitui o par (company_id, status).
    index("idx_leads_company_status_created").on(t.companyId, t.status, desc(t.createdAt)),
    index("idx_leads_metadata_gin").using("gin", t.metadata),
    // Migration 0008: pg_trgm p/ busca ILIKE '%termo%' (services.ts).
    index("idx_leads_name_trgm").using("gin", sql`${t.name} gin_trgm_ops`),
    index("idx_leads_email_trgm").using("gin", sql`${t.email} gin_trgm_ops`),
    index("idx_leads_phone_trgm").using("gin", sql`${t.phone} gin_trgm_ops`),
    index("idx_leads_cpf_trgm").using("gin", sql`${t.cpf} gin_trgm_ops`),
    index("idx_leads_document_trgm").using("gin", sql`${t.document} gin_trgm_ops`),
    uniqueIndex("uq_leads_company_cpf")
      .on(t.companyId, t.cpf)
      .where(sql`${t.cpf} IS NOT NULL AND ${t.cpf} <> ''`),
    uniqueIndex("uq_leads_company_document")
      .on(t.companyId, t.document)
      .where(sql`${t.document} IS NOT NULL AND ${t.document} <> ''`),
  ],
);

export const leadActivities = crmSchema.table(
  "lead_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: text("type").notNull().default("created"),
    title: text("title").notNull(),
    description: text("description"),
    actor: text("actor").notNull().default("system"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_lead_activities_lead_created").on(t.leadId, t.createdAt)],
);

export const USER_ROLES = ["admin", "operator", "viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const users = crmSchema.table(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").$type<UserRole>().notNull().default("operator"),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_users_email_lower").on(sql`lower(${t.email})`),
    index("idx_users_company_id").on(t.companyId),
  ],
);

export const apiKeys = crmSchema.table("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------- wizard analytics */
/** Eventos do funil de uso dos wizards de cadastro (sem valores de campo —
 *  apenas etapa, nomes de campos com erro e durações). Ver migration 0007. */
export const wizardEvents = crmSchema.table(
  "wizard_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: text("session_id").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    formId: text("form_id").notNull(),
    event: text("event").notNull(),
    stepId: text("step_id"),
    stepIndex: integer("step_index"),
    /** Apenas NOMES de campos (ex.: ["cpf","email"]) — nunca valores digitados. */
    fields: jsonb("fields").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    durationMs: integer("duration_ms"),
    /** Motivo do abandono: cancel | pagehide | unmount. */
    reason: text("reason"),
    /** Sessão retomada de rascunho (começou numa etapa > 0). */
    resumed: boolean("resumed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_wizard_events_form_event_created").on(t.formId, t.event, t.createdAt),
    index("idx_wizard_events_session").on(t.sessionId),
  ],
);

/* ------------------------------------------------------- integrações */
/** Conexão de um provedor (catálogo em lib/integrations/registry) a uma
 *  empresa (tenant). Segredos do config vão criptografados (AES-GCM). */
export const providerConnections = crmSchema.table(
  "provider_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    status: text("status").$type<"not_connected" | "connected" | "error" | "configuring">().notNull().default("configuring"),
    config: jsonb("config").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    lastError: text("last_error"),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_provider_connections_company_provider").on(t.companyId, t.providerId),
    index("idx_provider_connections_company_id").on(t.companyId),
  ],
);

/* ---------------------------------------------------------------- campanhas */

export const CAMPAIGN_CHANNELS = ["whatsapp", "email", "sms", "telegram"] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];

export const CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "sending",
  "paused",
  "completed",
  "failed",
  "cancelled",
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const DELIVERY_STATUSES = ["pending", "sent", "simulated", "failed", "skipped"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface CampaignTemplate {
  subject?: string | null;
  body: string;
}

export type CampaignTemplates = Partial<Record<CampaignChannel, CampaignTemplate>>;

export interface CampaignAudience {
  status?: string | null;
  source?: string | null;
  q?: string | null;
  min_score?: number | null;
  /** Restricao explicita a leads (API); null/ausente = filtros acima. */
  lead_ids?: string[] | null;
}

export const campaigns = crmSchema.table(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description"),
    channels: jsonb("channels").$type<CampaignChannel[]>().notNull().default(sql`'[]'::jsonb`),
    templates: jsonb("templates").$type<CampaignTemplates>().notNull().default(sql`'{}'::jsonb`),
    audience: jsonb("audience").$type<CampaignAudience>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").$type<CampaignStatus>().notNull().default("draft"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    enqueuedAt: timestamp("enqueued_at", { withTimezone: true }),
    audienceCount: integer("audience_count").notNull().default(0),
    createdBy: text("created_by"),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_campaigns_company_id").on(t.companyId),
    index("idx_campaigns_niche_id").on(t.nicheId),
    index("idx_campaigns_status").on(t.status),
    index("idx_campaigns_created_at").on(t.createdAt),
  ],
);

export const campaignDeliveries = crmSchema.table(
  "campaign_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    channel: text("channel").$type<CampaignChannel>().notNull(),
    recipient: text("recipient").notNull().default(""),
    subject: text("subject"),
    body: text("body").notNull().default(""),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_campaign_deliveries_campaign_lead_channel").on(t.campaignId, t.leadId, t.channel),
    index("idx_campaign_deliveries_campaign_status").on(t.campaignId, t.status),
    index("idx_campaign_deliveries_campaign_channel").on(t.campaignId, t.channel),
    index("idx_campaign_deliveries_lead_id").on(t.leadId),
  ],
);

/* ------------------------------------------- leads: campos dinâmicos / IO */

/** Tipos de campo dinâmico (espelha o CHECK de lead_fields.type na 0006). */
export const LEAD_FIELD_TYPES = [
  "text",
  "email",
  "phone",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "textarea",
  "url",
] as const;
export type LeadFieldType = (typeof LEAD_FIELD_TYPES)[number];

export interface FieldValidationRules {
  min?: number;
  max?: number;
  min_length?: number;
  max_length?: number;
  regex?: string;
  mask?: string;
}

export const leadFields = crmSchema.table(
  "lead_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nicheId: uuid("niche_id")
      .notNull()
      .references(() => niches.id, { onDelete: "cascade" }),
    // NULL = vale para todas as empresas que usam o nicho.
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: text("type").$type<LeadFieldType>().notNull().default("text"),
    required: boolean("required").notNull().default(false),
    unique: boolean("unique").notNull().default(false),
    defaultValue: text("default_value"),
    options: jsonb("options").$type<(string | { value: string; label: string })[]>().notNull().default(sql`'[]'::jsonb`),
    validationRules: jsonb("validation_rules").$type<FieldValidationRules>().notNull().default(sql`'{}'::jsonb`),
    order: integer("order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    isSystem: boolean("is_system").notNull().default(false),
    showInList: boolean("show_in_list").notNull().default(false),
    filterable: boolean("filterable").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_lead_fields_niche_order").on(t.nicheId, t.order, t.createdAt),
    index("idx_lead_fields_company").on(t.companyId),
  ],
);

export const leadFieldAudit = crmSchema.table("lead_field_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  leadFieldId: uuid("lead_field_id").references(() => leadFields.id, { onDelete: "set null" }),
  nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  action: text("action").$type<"created" | "updated" | "deactivated" | "deleted" | "reordered" | "type_changed">().notNull(),
  actor: text("actor").notNull().default("system"),
  before: jsonb("before").$type<Record<string, unknown> | null>(),
  after: jsonb("after").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leadImports = crmSchema.table(
  "lead_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id")
      .notNull()
      .references(() => niches.id, { onDelete: "cascade" }),
    actor: text("actor").notNull().default("ui"),
    format: text("format").notNull().default("csv"),
    filename: text("filename"),
    fileHash: text("file_hash"),
    status: text("status").$type<"queued" | "running" | "completed" | "failed">().notNull().default("queued"),
    dedupKey: text("dedup_key").notNull().default("auto"),
    dedupAction: text("dedup_action").$type<"skip" | "update" | "create">().notNull().default("update"),
    mapping: jsonb("mapping").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    // Linhas ja mapeadas/validadas no cliente, processadas em chunks retomaveis.
    rows: jsonb("rows").$type<Record<string, unknown>[]>().notNull().default(sql`'[]'::jsonb`),
    errors: jsonb("errors").$type<{ row: number; message: string }[]>().notNull().default(sql`'[]'::jsonb`),
    totalRows: integer("total_rows").notNull().default(0),
    processedRows: integer("processed_rows").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    updatedCount: integer("updated_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_lead_imports_company_created").on(t.companyId, t.createdAt),
    index("idx_lead_imports_status").on(t.status),
  ],
);

export const leadExports = crmSchema.table(
  "lead_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    actor: text("actor").notNull().default("ui"),
    format: text("format").notNull().default("csv"),
    filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    columns: jsonb("columns").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    includeInactive: boolean("include_inactive").notNull().default(false),
    status: text("status").$type<"queued" | "ready" | "failed">().notNull().default("queued"),
    rowCount: integer("row_count"),
    filename: text("filename"),
    contentType: text("content_type"),
    // Arquivo gerado em texto (csv/json/txt/tsv) ou base64 (xlsx). Expira em 24h.
    content: text("content"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '24 hours'`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_lead_exports_actor_created").on(t.actor, t.createdAt),
    index("idx_lead_exports_expires").on(t.expiresAt),
  ],
);

export const leadWebhookMappings = crmSchema.table(
  "lead_webhook_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id")
      .notNull()
      .references(() => niches.id, { onDelete: "cascade" }),
    secretHash: text("secret_hash").notNull(),
    mapping: jsonb("mapping").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_lead_webhook_mappings_provider").on(t.provider, t.isActive)],
);

export const leadWebhookDeliveries = crmSchema.table(
  "lead_webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mappingId: uuid("mapping_id").references(() => leadWebhookMappings.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").$type<"received" | "processed" | "failed">().notNull().default("received"),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    error: text("error"),
    attempts: integer("attempts").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_lead_webhook_deliveries_failed").on(t.createdAt),
    index("idx_lead_webhook_deliveries_provider_created").on(t.provider, t.createdAt),
  ],
);

/* ------------------------------------------- applications (módulo admin) */

/** Status de uma aplicação cadastrada (espelha o CHECK da migration 0007). */
export const APP_STATUSES = ["active", "inactive", "draft"] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

/** Campos editáveis de uma aplicação (formulário admin). */
export interface ApplicationFields {
  name: string;
  description: string | null;
  /** Versão semântica (x.y.z) exibida publicamente — distinta de app_versions.version_number. */
  version: string;
  status: AppStatus;
  iconUrl: string | null;
  settings: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

export const applications = crmSchema.table(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    version: text("version").notNull(),
    status: text("status").$type<AppStatus>().notNull().default("draft"),
    iconUrl: text("icon_url"),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_applications_name_lower").on(sql`lower(${t.name})`),
    index("idx_applications_status").on(t.status),
    index("idx_applications_updated_at").on(t.updatedAt),
  ],
);

/** Snapshot imutável da aplicação a cada edição/rollback (migration 0007). */
export const appVersions = crmSchema.table(
  "app_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    /** Sequência por aplicação (1, 2, 3…), independente do versionamento semântico. */
    versionNumber: integer("version_number").notNull(),
    semver: text("semver").notNull(),
    snapshot: jsonb("snapshot").$type<ApplicationFields>().notNull(),
    changeSummary: text("change_summary").notNull().default(""),
    /** Versão de origem quando esta nasceu de um rollback (null = edição comum/seed). */
    sourceVersionId: uuid("source_version_id").references((): AnyPgColumn => appVersions.id, { onDelete: "set null" }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_app_versions_app_number").on(t.appId, t.versionNumber),
    index("idx_app_versions_app_created").on(t.appId, t.createdAt),
  ],
);

/** Log de auditoria campo a campo (imutável por convenção do serviço). */
export const appAuditLog = crmSchema.table(
  "app_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").$type<"created" | "updated" | "status_changed" | "rollback">().notNull(),
    field: text("field"),
    oldValue: jsonb("old_value").$type<unknown>(),
    newValue: jsonb("new_value").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_app_audit_log_app_created").on(t.appId, t.createdAt),
    index("idx_app_audit_log_user_id").on(t.userId),
  ],
);

/* ------------------------------------------------------------------ tipos */

export interface Stage {
  key: string;
  label: string;
  color?: string;
}

/** Legado (niches.custom_fields) aceita "boolean"; o canonico novo e "checkbox". */
export type CustomFieldType = LeadFieldType | "boolean";

export interface CustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  options?: (string | { value: string; label: string })[];
  required?: boolean;
  unique?: boolean;
  default_value?: string | null;
  validation_rules?: FieldValidationRules;
  order?: number;
  is_active?: boolean;
  is_system?: boolean;
  show_in_list?: boolean;
  filterable?: boolean;
}

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type Niche = typeof niches.$inferSelect;
export type Company = typeof companies.$inferSelect;
export type LeadActivity = typeof leadActivities.$inferSelect;
export type WizardEventRow = typeof wizardEvents.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type User = typeof users.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type NewCampaign = typeof campaigns.$inferInsert;
export type CampaignDelivery = typeof campaignDeliveries.$inferSelect;
export type ProviderConnectionRow = typeof providerConnections.$inferSelect;
export type LeadFieldRow = typeof leadFields.$inferSelect;
export type NewLeadField = typeof leadFields.$inferInsert;
export type LeadFieldAuditRow = typeof leadFieldAudit.$inferSelect;
export type LeadImportRow = typeof leadImports.$inferSelect;
export type LeadExportRow = typeof leadExports.$inferSelect;
export type LeadWebhookMappingRow = typeof leadWebhookMappings.$inferSelect;
export type LeadWebhookDeliveryRow = typeof leadWebhookDeliveries.$inferSelect;
export type ApplicationRow = typeof applications.$inferSelect;
export type AppVersionRow = typeof appVersions.$inferSelect;
export type AppAuditLogRow = typeof appAuditLog.$inferSelect;

export const DEFAULT_STAGES: Stage[] = [
  { key: "novo", label: "Novo", color: "#2563eb" },
  { key: "contato", label: "Em contato", color: "#d97706" },
  { key: "qualificado", label: "Qualificado", color: "#38bdf8" },
  { key: "proposta", label: "Proposta", color: "#6366f1" },
  { key: "ganho", label: "Ganho", color: "#2563eb" },
  { key: "perdido", label: "Perdido", color: "#dc2626" },
];
