import {
  type AnyPgColumn,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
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
    // Chat (estilo ManyChat): identidade multicanal do contato. Tags e campos
    // customizados seguem em metadata (tags ja indexado/filtrado na listagem).
    channelUserId: text("channel_user_id"),
    chatChannel: text("chat_channel"),
    firstInteractionAt: timestamp("first_interaction_at", { withTimezone: true }),
    lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true }),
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
    // Migration 0013: parcial, p/ follow-ups do dashboard sem seq scan.
    index("idx_leads_follow_up_at")
      .on(sql`(${t.metadata}->>'follow_up_at')`)
      .where(sql`${t.metadata} ? 'follow_up_at'`),
    // Migration 0013: covering dos agregados do dashboard (index-only scan).
    index("idx_leads_company_status_niche").on(t.companyId, t.status, t.nicheId),
    // Migration 0008: pg_trgm p/ busca ILIKE '%termo%' (services.ts).
    index("idx_leads_name_trgm").using("gin", sql`${t.name} gin_trgm_ops`),
    index("idx_leads_email_trgm").using("gin", sql`${t.email} gin_trgm_ops`),
    index("idx_leads_phone_trgm").using("gin", sql`${t.phone} gin_trgm_ops`),
    index("idx_leads_cpf_trgm").using("gin", sql`${t.cpf} gin_trgm_ops`),
    index("idx_leads_document_trgm").using("gin", sql`${t.document} gin_trgm_ops`),
    index("idx_leads_company_channel_user")
      .on(t.companyId, t.channelUserId)
      .where(sql`${t.channelUserId} IS NOT NULL`),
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

/* ------------------------------------------------- pool de envio de e-mail */
/** Conta de envio de e-mail do pool (migration 0016): várias contas do
 *  mesmo serviço por empresa (ex.: vários SMTPs), cada uma com cota
 *  (sendQuota/sendQuotaPeriod) e limite por hora. Separada de
 *  providerConnections, que segue sendo uma conexão por provedor. */
export const EMAIL_QUOTA_PERIODS = ["day", "month", "total"] as const;
export type EmailQuotaPeriod = (typeof EMAIL_QUOTA_PERIODS)[number];

export const emailSenderAccounts = crmSchema.table(
  "email_sender_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    providerId: text("provider_id").$type<"resend" | "amazon-ses" | "smtp">().notNull(),
    label: text("label").notNull(),
    status: text("status").$type<"connected" | "error" | "configuring">().notNull().default("configuring"),
    config: jsonb("config").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    sendingEnabled: boolean("sending_enabled").notNull().default(true),
    sendQuota: integer("send_quota"),
    sendQuotaPeriod: text("send_quota_period").$type<EmailQuotaPeriod>().notNull().default("day"),
    hourlyLimit: integer("hourly_limit"),
    priority: integer("priority").notNull().default(100),
    lastError: text("last_error"),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_email_sender_accounts_company").on(t.companyId, t.sendingEnabled, t.status),
  ],
);

/* ---------------------------------------------------------------- campanhas */

export const CAMPAIGN_CHANNELS = ["whatsapp", "email", "sms", "telegram", "voice"] as const;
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
  /** Texto puro (fallback multipart / canais de texto). */
  body: string;
  /** HTML compilado do editor visual (canal email; null = só texto). */
  html?: string | null;
  /** Documento editável (blocos) do editor visual — tipo em lib/email/blocks. */
  blocks?: import("../lib/email/blocks").EmailDocument | null;
  /** Preheader do e-mail (texto de prévia na caixa de entrada). */
  preheader?: string | null;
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
    // HTML renderizado por lead (canal email, migration 0015); null = só texto.
    html: text("html"),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    provider: text("provider"),
    // Conta do pool de e-mail que enviou (migration 0016); label é snapshot.
    senderAccountId: uuid("sender_account_id").references(() => emailSenderAccounts.id, {
      onDelete: "set null",
    }),
    senderLabel: text("sender_label"),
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

/** Livro de uso do pool: reserva ('reserved') antes do envio, fecha
 *  'sent'/'failed'. Base da contagem de cota e limite por hora. */
export const emailSendEvents = crmSchema.table(
  "email_send_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    senderAccountId: uuid("sender_account_id")
      .notNull()
      .references(() => emailSenderAccounts.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    campaignDeliveryId: uuid("campaign_delivery_id").references(() => campaignDeliveries.id, {
      onDelete: "set null",
    }),
    kind: text("kind").$type<"campaign" | "test">().notNull().default("campaign"),
    status: text("status").$type<"reserved" | "sent" | "failed">().notNull().default("reserved"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_email_send_events_account_created").on(t.senderAccountId, t.createdAt),
    index("idx_email_send_events_company_created").on(t.companyId, t.createdAt),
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
export type EmailSenderAccountRow = typeof emailSenderAccounts.$inferSelect;
export type EmailSendEventRow = typeof emailSendEvents.$inferSelect;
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

/* ===================================================================== */
/* Chat estilo ManyChat (migration 0009)                                  */
/* ===================================================================== */

/** Canais suportados pelo modulo de chat. */
export const CHAT_CHANNELS = ["web", "whatsapp", "instagram", "messenger", "telegram", "tiktok"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

export interface FlowNodePosition {
  x: number;
  y: number;
}

export interface FlowButton {
  label: string;
  url?: string;
  postback?: string;
}

export interface FlowBranch {
  field: string;
  operator: string;
  value?: unknown;
  next_node: string;
}

/** Nó do grafo de fluxo (contrato entre canvas, engine e IA). */
export interface FlowNode {
  type: string;
  title?: string;
  position?: FlowNodePosition;
  text?: string;
  image_url?: string;
  quick_replies?: string[];
  buttons?: FlowButton[];
  next_node?: string | null;
  /** user_input */
  field?: string;
  question?: string;
  validation?: "email" | "phone" | "any" | string;
  regex?: string;
  max_retries?: number;
  fallback_node?: string | null;
  fallback_message?: string;
  success_message?: string;
  /** condition */
  branches?: FlowBranch[];
  default_node?: string | null;
  /** set_field / tag / webhook / delay / ai_step / goto */
  value?: unknown;
  tag?: string;
  url?: string;
  method?: string;
  delay_seconds?: number;
  prompt?: string;
  use_knowledge?: boolean;
  capture_fields?: string[];
  flow_id?: string;
  node_id?: string;
  [key: string]: unknown;
}

export interface FlowEdge {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string;
  label?: string;
}

export interface FlowDefinition {
  start_node: string;
  nodes: Record<string, FlowNode>;
  edges?: FlowEdge[];
}

export interface ConversationFlowState {
  current_node?: string | null;
  flow_id?: string | null;
  collected?: Record<string, unknown>;
  retry_count?: number;
  completed?: boolean;
  fallback?: boolean;
  [key: string]: unknown;
}

export const chatFlows = crmSchema.table(
  "chat_flows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description"),
    definition: jsonb("definition").$type<FlowDefinition>().notNull().default(sql`'{}'::jsonb`),
    triggerType: text("trigger_type").notNull().default("manual"),
    triggerConfig: jsonb("trigger_config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_chat_flows_company").on(t.companyId),
    index("idx_chat_flows_company_active").on(t.companyId, t.isActive),
  ],
);

export const chatConversations = crmSchema.table(
  "chat_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    flowId: uuid("flow_id").references(() => chatFlows.id, { onDelete: "set null" }),
    channel: text("channel").notNull().default("web"),
    channelUserId: text("channel_user_id").notNull(),
    mode: text("mode").notNull().default("flow"),
    status: text("status").notNull().default("open"),
    priority: text("priority").notNull().default("normal"),
    assignedTo: text("assigned_to"),
    botPaused: boolean("bot_paused").notNull().default(false),
    handoff: boolean("handoff").notNull().default(false),
    flowState: jsonb("flow_state").$type<ConversationFlowState>().notNull().default(sql`'{}'::jsonb`),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_chat_conv_company_channel_user").on(t.companyId, t.channel, t.channelUserId),
    index("idx_chat_conv_company_status").on(t.companyId, t.status),
    index("idx_chat_conv_company_lastmsg").on(t.companyId, t.lastMessageAt),
    index("idx_chat_conv_lead").on(t.leadId),
  ],
);

export const chatMessages = crmSchema.table(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    channel: text("channel"),
    channelMessageId: text("channel_message_id"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_chat_msg_conv_created").on(t.conversationId, t.createdAt),
    index("idx_chat_msg_role").on(t.role),
  ],
);

export const chatChannelConnections = crmSchema.table(
  "chat_channel_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    status: text("status").notNull().default("disconnected"),
    externalId: text("external_id"),
    accessToken: text("access_token"),
    webhookSecret: text("webhook_secret"),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_chat_channel_company_channel").on(t.companyId, t.channel)],
);

export const chatGrowthTriggers = crmSchema.table(
  "chat_growth_triggers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    name: text("name").notNull().default(""),
    channel: text("channel").notNull().default("web"),
    enabled: boolean("enabled").notNull().default(true),
    flowId: uuid("flow_id").references(() => chatFlows.id, { onDelete: "set null" }),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_chat_triggers_company_enabled").on(t.companyId, t.enabled),
    index("idx_chat_triggers_type").on(t.type),
  ],
);

export const chatKnowledgeEntries = crmSchema.table(
  "chat_knowledge_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    sourceType: text("source_type").notNull().default("text"),
    url: text("url"),
    content: text("content").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_chat_knowledge_company").on(t.companyId)],
);

export const chatTagDefs = crmSchema.table(
  "chat_tag_defs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_chat_tag_defs_company_name").on(t.companyId, t.name)],
);

export const chatTagAutomations = crmSchema.table(
  "chat_tag_automations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    tagName: text("tag_name").notNull(),
    actionType: text("action_type").notNull().default("webhook"),
    actionPayload: jsonb("action_payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_chat_tag_auto_company_tag").on(t.companyId, t.tagName)],
);

export interface SequenceStepMessage {
  text: string;
  image_url?: string;
  buttons?: FlowButton[];
  quick_replies?: string[];
}

export interface SequenceStep {
  delay_hours: number;
  message: SequenceStepMessage;
}

export const chatSequences = crmSchema.table(
  "chat_sequences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    steps: jsonb("steps").$type<SequenceStep[]>().notNull().default(sql`'[]'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_chat_sequences_company").on(t.companyId)],
);

export const chatSequenceEnrollments = crmSchema.table(
  "chat_sequence_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => chatSequences.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    currentStep: integer("current_step").notNull().default(0),
    nextSendAt: timestamp("next_send_at", { withTimezone: true }),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_chat_seq_enroll_due").on(t.nextSendAt, t.status),
    index("idx_chat_seq_enroll_lead").on(t.leadId),
    uniqueIndex("uq_chat_seq_enroll_seq_lead").on(t.sequenceId, t.leadId),
  ],
);

export const chatFlowSchedules = crmSchema.table(
  "chat_flow_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => chatConversations.id, { onDelete: "cascade" }),
    nextNode: text("next_node").notNull(),
    resumeAt: timestamp("resume_at", { withTimezone: true }).notNull(),
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_chat_flow_schedules_due").on(t.resumeAt)],
);

export interface ChatBroadcastMessage {
  text: string;
  image_url?: string;
  buttons?: FlowButton[];
  quick_replies?: string[];
  message_tag?: string;
}

export interface ChatBroadcastSegment {
  tags?: string[];
  tag_mode?: "any" | "all";
  status?: string;
  source?: string;
  q?: string;
  active_only?: boolean;
  channel?: string;
}

export const chatBroadcasts = crmSchema.table(
  "chat_broadcasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    message: jsonb("message").$type<ChatBroadcastMessage>().notNull().default(sql`'{}'::jsonb`),
    channels: jsonb("channels").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    segment: jsonb("segment").$type<ChatBroadcastSegment>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("draft"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    recipientCount: integer("recipient_count").notNull().default(0),
    deliveredCount: integer("delivered_count").notNull().default(0),
    readCount: integer("read_count").notNull().default(0),
    repliedCount: integer("replied_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_chat_broadcasts_company").on(t.companyId),
    index("idx_chat_broadcasts_company_status").on(t.companyId, t.status),
  ],
);

export type ChatFlowRow = typeof chatFlows.$inferSelect;
export type NewChatFlow = typeof chatFlows.$inferInsert;
export type ChatConversationRow = typeof chatConversations.$inferSelect;
export type ChatMessageRow = typeof chatMessages.$inferSelect;
export type ChatChannelConnectionRow = typeof chatChannelConnections.$inferSelect;
export type ChatGrowthTriggerRow = typeof chatGrowthTriggers.$inferSelect;
export type ChatKnowledgeEntryRow = typeof chatKnowledgeEntries.$inferSelect;
export type ChatBroadcastRow = typeof chatBroadcasts.$inferSelect;
export type ChatSequenceRow = typeof chatSequences.$inferSelect;
export type ChatSequenceEnrollmentRow = typeof chatSequenceEnrollments.$inferSelect;
export type ChatTagDefRow = typeof chatTagDefs.$inferSelect;
export type ChatTagAutomationRow = typeof chatTagAutomations.$inferSelect;
export type ChatFlowScheduleRow = typeof chatFlowSchedules.$inferSelect;

/* ===================================================================== */
/* CX Suite (migration 0010) — tenant = companies, contato = leads       */
/* ===================================================================== */

export const CX_TICKET_STATUSES = ["new", "open", "pending", "resolved", "closed"] as const;
export type CxTicketStatus = (typeof CX_TICKET_STATUSES)[number];
export const CX_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type CxPriority = (typeof CX_PRIORITIES)[number];
export const CX_ARTICLE_STATUSES = ["draft", "review", "published", "archived"] as const;
export type CxArticleStatus = (typeof CX_ARTICLE_STATUSES)[number];

export const cxTickets = crmSchema.table(
  "cx_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => chatConversations.id, { onDelete: "set null" }),
    subject: text("subject").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").$type<CxTicketStatus>().notNull().default("new"),
    priority: text("priority").$type<CxPriority>().notNull().default("normal"),
    channel: text("channel").notNull().default("web_form"),
    queueId: text("queue_id"),
    assigneeId: text("assignee_id"),
    tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    sentiment: doublePrecision("sentiment").notNull().default(0),
    firstResponseDue: timestamp("first_response_due", { withTimezone: true }),
    resolutionDue: timestamp("resolution_due", { withTimezone: true }),
    firstRespondedAt: timestamp("first_responded_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    csat: integer("csat"),
    viewingBy: jsonb("viewing_by").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_cx_tickets_company_status").on(t.companyId, t.status, desc(t.createdAt)),
    index("idx_cx_tickets_lead").on(t.leadId),
  ],
);

export const cxTicketMessages = crmSchema.table(
  "cx_ticket_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id").notNull().references(() => cxTickets.id, { onDelete: "cascade" }),
    direction: text("direction").notNull().default("in"),
    author: text("author").notNull().default(""),
    body: text("body").notNull().default(""),
    channel: text("channel").notNull().default("email"),
    channelMessageId: text("channel_message_id"),
    attachments: jsonb("attachments").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    isInternal: boolean("is_internal").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_msg_ticket_created").on(t.ticketId, t.createdAt)],
);

export const cxTicketEvents = crmSchema.table(
  "cx_ticket_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id").notNull().references(() => cxTickets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actor: text("actor").notNull().default("system"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_ticket_events_ticket").on(t.ticketId, t.createdAt)],
);

export const cxKbCategories = crmSchema.table("cx_kb_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  parentId: uuid("parent_id").references((): AnyPgColumn => cxKbCategories.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxArticles = crmSchema.table(
  "cx_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    categoryId: uuid("category_id").references(() => cxKbCategories.id, { onDelete: "set null" }),
    tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    language: text("language").notNull().default("pt-BR"),
    status: text("status").$type<CxArticleStatus>().notNull().default("draft"),
    version: integer("version").notNull().default(1),
    visibility: text("visibility").notNull().default("public"),
    views: integer("views").notNull().default(0),
    helpful: integer("helpful").notNull().default(0),
    notHelpful: integer("not_helpful").notNull().default(0),
    embedding: jsonb("embedding").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    publishAt: timestamp("publish_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("idx_cx_articles_company_status").on(t.companyId, t.status)],
);

export const cxArticleVersions = crmSchema.table("cx_article_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").notNull().references(() => cxArticles.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxArticleFeedback = crmSchema.table("cx_article_feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").notNull().references(() => cxArticles.id, { onDelete: "cascade" }),
  helpful: boolean("helpful").notNull(),
  comment: text("comment").notNull().default(""),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxTicketArticleLinks = crmSchema.table("cx_ticket_article_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  ticketId: uuid("ticket_id").notNull().references(() => cxTickets.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").notNull().references(() => cxArticles.id, { onDelete: "cascade" }),
  resolved: boolean("resolved").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxQueues = crmSchema.table("cx_queues", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  skill: text("skill").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxAgentProfiles = crmSchema.table("cx_agent_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  skills: jsonb("skills").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  capacity: integer("capacity").notNull().default(10),
  shift: text("shift").notNull().default("business"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxRoutingRules = crmSchema.table(
  "cx_routing_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    priority: integer("priority").notNull().default(100),
    condition: text("condition").notNull().default(""),
    actions: jsonb("actions").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_rules_company_priority").on(t.companyId, t.priority)],
);

export const cxWorkflows = crmSchema.table("cx_workflows", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  definition: jsonb("definition").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  isActive: boolean("is_active").notNull().default(true),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxWorkflowRuns = crmSchema.table("cx_workflow_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  workflowId: uuid("workflow_id").notNull().references(() => cxWorkflows.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("running"),
  logs: jsonb("logs").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  attempts: integer("attempts").notNull().default(0),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxApprovals = crmSchema.table("cx_approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  approvers: jsonb("approvers").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  currentLevel: integer("current_level").notNull().default(0),
  status: text("status").notNull().default("pending"),
  decisions: jsonb("decisions").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxBots = crmSchema.table("cx_bots", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  minConfidence: doublePrecision("min_confidence").notNull().default(0.12),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxFaqEntries = crmSchema.table("cx_faq_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  botId: uuid("bot_id").references(() => cxBots.id, { onDelete: "set null" }),
  question: text("question").notNull(),
  answer: text("answer").notNull().default(""),
  articleId: uuid("article_id").references(() => cxArticles.id, { onDelete: "set null" }),
  variations: jsonb("variations").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxBotConversations = crmSchema.table("cx_bot_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  botId: uuid("bot_id").references(() => cxBots.id, { onDelete: "set null" }),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
  messages: jsonb("messages").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  contained: boolean("contained").notNull().default(false),
  cost: doublePrecision("cost").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxAiConfigs = crmSchema.table("cx_ai_configs", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("mock"),
  model: text("model").notNull().default("mock-1"),
  temperature: doublePrecision("temperature").notNull().default(0.3),
  tokenBudget: integer("token_budget").notNull().default(100000),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxTranscriptions = crmSchema.table("cx_transcriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  ticketId: uuid("ticket_id").references(() => cxTickets.id, { onDelete: "set null" }),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
  segments: jsonb("segments").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  summary: text("summary").notNull().default(""),
  consent: boolean("consent").notNull().default(false),
  entities: jsonb("entities").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxJourneys = crmSchema.table("cx_journeys", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  definition: jsonb("definition").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxJourneyEnrollments = crmSchema.table(
  "cx_journey_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    journeyId: uuid("journey_id").notNull().references(() => cxJourneys.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    currentStep: integer("current_step").notNull().default(0),
    executions: jsonb("executions").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_journey_enroll_lead").on(t.leadId)],
);

export const cxLeadScoringRules = crmSchema.table("cx_lead_scoring_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  condition: jsonb("condition").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  points: integer("points").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxEmailEvents = crmSchema.table(
  "cx_email_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    deliveryId: uuid("delivery_id").references(() => campaignDeliveries.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_email_events_company_type").on(t.companyId, t.type, desc(t.createdAt))],
);

export const cxSegments = crmSchema.table("cx_segments", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  nicheId: uuid("niche_id").references(() => niches.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  definition: jsonb("definition").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  isDynamic: boolean("is_dynamic").notNull().default(true),
  memberIds: jsonb("member_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  memberCount: integer("member_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxContentVariants = crmSchema.table("cx_content_variants", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  segmentId: uuid("segment_id").references(() => cxSegments.id, { onDelete: "set null" }),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  cta: text("cta").notNull().default(""),
  status: text("status").notNull().default("draft"),
  promptVersion: text("prompt_version").notNull().default("v1"),
  aiGenerated: boolean("ai_generated").notNull().default(true),
  abGroup: text("ab_group").notNull().default("A"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxAbTests = crmSchema.table("cx_ab_tests", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  variantAId: uuid("variant_a_id").notNull().references(() => cxContentVariants.id, { onDelete: "cascade" }),
  variantBId: uuid("variant_b_id").notNull().references(() => cxContentVariants.id, { onDelete: "cascade" }),
  metric: text("metric").notNull().default("click"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cxOutboxEvents = crmSchema.table(
  "cx_outbox_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    published: boolean("published").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_outbox_unpublished").on(t.published, t.createdAt)],
);

export const cxAuditLog = crmSchema.table(
  "cx_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    actor: text("actor").notNull().default("system"),
    action: text("action").notNull(),
    entity: text("entity").notNull().default(""),
    entityId: text("entity_id").notNull().default(""),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_cx_audit_company_created").on(t.companyId, desc(t.createdAt))],
);

export const cxFeatureFlags = crmSchema.table(
  "cx_feature_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_cx_flags_company_key").on(t.companyId, t.key)],
);

export const cxAlertRules = crmSchema.table("cx_alert_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  metric: text("metric").notNull(),
  threshold: doublePrecision("threshold").notNull().default(0),
  comparator: text("comparator").notNull().default("<"),
  channel: text("channel").notNull().default("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ===================================================================== */
/* iGaming Engagement (migration 0011) — tenant = companies,             */
/* jogador = leads + ig_players. Valores monetarios numeric(18,4) sao    */
/* lidos pelo Drizzle como string; use Number(...) no servico.           */
/* ===================================================================== */

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });
type Json = Record<string, unknown>;

export const IG_CHANNELS = ["email", "sms", "whatsapp", "telegram", "push", "popup", "inbox", "viber", "ivr"] as const;
export type IgChannel = (typeof IG_CHANNELS)[number];

export const igPlayers = crmSchema.table(
  "ig_players",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    externalPlayerId: text("external_player_id").notNull(),
    country: text("country").notNull().default(""),
    currency: text("currency").notNull().default("BRL"),
    language: text("language").notNull().default("pt-BR"),
    timezone: text("timezone").notNull().default("America/Sao_Paulo"),
    kycStatus: text("kyc_status").notNull().default("unknown"),
    vipTier: text("vip_tier").notNull().default("bronze"),
    level: integer("level").notNull().default(1),
    xp: money("xp").notNull().default("0"),
    points: money("points").notNull().default("0"),
    tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    attributes: jsonb("attributes").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    consents: jsonb("consents").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    churnRisk: doublePrecision("churn_risk"),
    ltvPrediction: money("ltv_prediction"),
    anomalyScore: doublePrecision("anomaly_score"),
    nextBestAction: text("next_best_action"),
    // migration 0017 — spec v2 (Automação de CRM & Gamificação)
    selfExcluded: boolean("self_excluded").notNull().default(false),
    rfmScore: text("rfm_score").notNull().default(""),
    rfmCluster: text("rfm_cluster").notNull().default(""),
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    firstDepositAt: timestamp("first_deposit_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_players_company_external").on(t.companyId, t.externalPlayerId),
    uniqueIndex("uq_ig_players_company_lead").on(t.companyId, t.leadId).where(sql`${t.leadId} IS NOT NULL`),
    index("idx_ig_players_company").on(t.companyId),
  ],
);

export const igEvents = crmSchema.table(
  "ig_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    playerId: uuid("player_id").references(() => igPlayers.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_events_company_event").on(t.companyId, t.eventId),
    index("idx_ig_events_company_type_time").on(t.companyId, t.type, desc(t.occurredAt)),
    index("idx_ig_events_player_time").on(t.playerId, desc(t.occurredAt)),
  ],
);

export const igLedgerEntries = crmSchema.table(
  "ig_ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    account: text("account").notNull(), // points|bonus|wallet|jackpot
    amount: money("amount").notNull(),
    balanceAfter: money("balance_after"),
    referenceType: text("reference_type").notNull().default(""),
    referenceId: text("reference_id").notNull().default(""),
    idempotencyKey: text("idempotency_key").notNull(),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_ledger_idem").on(t.companyId, t.idempotencyKey),
    index("idx_ig_ledger_player_created").on(t.playerId, desc(t.createdAt)),
  ],
);

export const igAuditLog = crmSchema.table(
  "ig_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    actor: text("actor").notNull().default("system"),
    action: text("action").notNull(),
    entity: text("entity").notNull().default(""),
    entityId: text("entity_id").notNull().default(""),
    detail: jsonb("detail").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_audit_company_created").on(t.companyId, desc(t.createdAt))],
);

export const igJourneys = crmSchema.table(
  "ig_journeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status").$type<"draft" | "published" | "archived">().notNull().default("draft"),
    version: integer("version").notNull().default(1),
    definition: jsonb("definition").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    schedule: jsonb("schedule").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_journeys_company_status").on(t.companyId, t.status)],
);

export const igJourneyVersions = crmSchema.table(
  "ig_journey_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    journeyId: uuid("journey_id").notNull().references(() => igJourneys.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    definition: jsonb("definition").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("published"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_journey_versions").on(t.journeyId, t.version)],
);

export const igJourneyRuns = crmSchema.table(
  "ig_journey_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    journeyId: uuid("journey_id").notNull().references(() => igJourneys.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    state: text("state").$type<"active" | "waiting" | "completed" | "failed">().notNull().default("active"),
    currentNodeId: text("current_node_id"),
    variant: text("variant"),
    context: jsonb("context").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    waitingForEvent: text("waiting_for_event"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_journey_runs_active").on(t.journeyId, t.playerId).where(sql`${t.state} IN ('active', 'waiting')`),
    index("idx_ig_journey_runs_due").on(t.state, t.nextRunAt),
    index("idx_ig_journey_runs_company_created").on(t.companyId, desc(t.createdAt)),
  ],
);

export const igJourneyEventLog = crmSchema.table(
  "ig_journey_event_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => igJourneyRuns.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull().default(""),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_journey_log_run").on(t.runId, t.createdAt)],
);

export const igAutomationRules = crmSchema.table(
  "ig_automation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    eventType: text("event_type").notNull().default("*"),
    conditions: jsonb("conditions").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    actions: jsonb("actions").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    elseActions: jsonb("else_actions").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    accumulator: jsonb("accumulator").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    rateLimit: jsonb("rate_limit").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    priority: integer("priority").notNull().default(100),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_rules_company_active").on(t.companyId, t.isActive, t.priority)],
);

export const igRuleExecutions = crmSchema.table(
  "ig_rule_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id").notNull().references(() => igAutomationRules.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    playerId: uuid("player_id").references(() => igPlayers.id, { onDelete: "set null" }),
    matched: boolean("matched").notNull().default(false),
    effects: jsonb("effects").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_rule_executions").on(t.companyId, t.ruleId, t.eventId)],
);

export const igAccumulators = crmSchema.table(
  "ig_accumulators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id").references(() => igAutomationRules.id, { onDelete: "cascade" }),
    accKey: text("acc_key").notNull(),
    windowSec: text("window").notNull().default("lifetime"),
    periodKey: text("period_key").notNull().default("all"),
    value: money("value").notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_accumulators").on(t.companyId, t.playerId, t.accKey, t.periodKey)],
);

export const igSegments = crmSchema.table(
  "ig_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    definition: jsonb("definition").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    isDynamic: boolean("is_dynamic").notNull().default(true),
    memberPlayerIds: jsonb("member_player_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    memberCount: integer("member_count").notNull().default(0),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_segments_company").on(t.companyId)],
);

export const igTemplates = crmSchema.table(
  "ig_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    templateKey: text("template_key").notNull(),
    name: text("name").notNull().default(""),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    version: integer("version").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_templates").on(t.companyId, t.channel, t.templateKey)],
);

export const igMessages = crmSchema.table(
  "ig_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    channel: text("channel").notNull(),
    templateKey: text("template_key").notNull().default(""),
    subject: text("subject"),
    body: text("body").notNull().default(""),
    status: text("status").notNull().default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    journeyRunId: uuid("journey_run_id").references(() => igJourneyRuns.id, { onDelete: "set null" }),
    fallbackFrom: text("fallback_from"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ig_messages_company_created").on(t.companyId, desc(t.createdAt)),
    index("idx_ig_messages_player_channel").on(t.playerId, t.channel, desc(t.createdAt)),
    index("idx_ig_messages_provider_mid").on(t.providerMessageId),
  ],
);

export const igLevels = crmSchema.table(
  "ig_levels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    level: integer("level").notNull(),
    xpRequired: money("xp_required").notNull().default("0"),
    rewardPoints: money("reward_points").notNull().default("0"),
    badge: text("badge").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_levels_company_level").on(t.companyId, t.level)],
);

export const igBonusTemplates = crmSchema.table(
  "ig_bonus_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull().default(""),
    bonusType: text("bonus_type").notNull().default("deposit_percent"),
    config: jsonb("config").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    budgetTotal: money("budget_total"),
    budgetSpent: money("budget_spent").notNull().default("0"),
    dailyCap: money("daily_cap"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_bonus_templates_company_code").on(t.companyId, t.code)],
);

export const igMissions = crmSchema.table(
  "ig_missions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("daily"),
    goal: jsonb("goal").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    target: money("target").notNull().default("1"),
    rewardPoints: money("reward_points").notNull().default("0"),
    rewardBonusTemplateId: uuid("reward_bonus_template_id"),
    parentMissionId: uuid("parent_mission_id").references((): AnyPgColumn => igMissions.id, { onDelete: "set null" }),
    claimMode: text("claim_mode").$type<"auto" | "manual">().notNull().default("auto"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_missions_company_active").on(t.companyId, t.isActive)],
);

export const igPlayerMissions = crmSchema.table(
  "ig_player_missions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id").notNull().references(() => igMissions.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull().default("all"),
    progress: money("progress").notNull().default("0"),
    status: text("status").$type<"in_progress" | "completed" | "claimed" | "expired">().notNull().default("in_progress"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_player_missions").on(t.missionId, t.playerId, t.periodKey)],
);

export const igTournaments = crmSchema.table(
  "ig_tournaments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    metric: text("metric").$type<"max_bet" | "max_multiplier" | "rounds" | "points">().notNull().default("points"),
    status: text("status").$type<"draft" | "active" | "finished" | "cancelled">().notNull().default("draft"),
    entryMode: text("entry_mode").$type<"auto" | "optin" | "segment">().notNull().default("auto"),
    segmentId: uuid("segment_id").references(() => igSegments.id, { onDelete: "set null" }),
    prizes: jsonb("prizes").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_tournaments_company_status").on(t.companyId, t.status)],
);

export const igTournamentEntries = crmSchema.table(
  "ig_tournament_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    tournamentId: uuid("tournament_id").notNull().references(() => igTournaments.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    score: money("score").notNull().default("0"),
    entryCount: integer("entry_count").notNull().default(0),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_tournament_entries").on(t.tournamentId, t.playerId)],
);

export const igMedals = crmSchema.table(
  "ig_medals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    medalKey: text("medal_key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    rule: jsonb("rule").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_medals_company_key").on(t.companyId, t.medalKey)],
);

export const igPlayerMedals = crmSchema.table(
  "ig_player_medals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    medalId: uuid("medal_id").notNull().references(() => igMedals.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    awardedAt: timestamp("awarded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_player_medals").on(t.medalId, t.playerId)],
);

export const igStoreItems = crmSchema.table(
  "ig_store_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("bonus"),
    pointsCost: money("points_cost").notNull().default("0"),
    stock: integer("stock"),
    perPlayerLimit: integer("per_player_limit"),
    validityDays: integer("validity_days"),
    bonusTemplateId: uuid("bonus_template_id"),
    bonusAmount: money("bonus_amount"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_store_items_company").on(t.companyId, t.isActive)],
);

export const igRedemptions = crmSchema.table(
  "ig_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull().references(() => igStoreItems.id, { onDelete: "cascade" }),
    pointsSpent: money("points_spent").notNull().default("0"),
    status: text("status").$type<"pending" | "approved" | "shipped" | "fulfilled" | "cancelled">().notNull().default("pending"),
    bonusId: uuid("bonus_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_redemptions_idem").on(t.companyId, t.idempotencyKey),
    index("idx_ig_redemptions_player").on(t.playerId, desc(t.createdAt)),
  ],
);

export const igMinigames = crmSchema.table(
  "ig_minigames",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    gameKey: text("game_key").notNull(),
    name: text("name").notNull(),
    prizes: jsonb("prizes").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    dailyLimit: integer("daily_limit").notNull().default(1),
    cooldownSeconds: integer("cooldown_seconds").notNull().default(0),
    eligibility: jsonb("eligibility").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_minigames_company_key").on(t.companyId, t.gameKey)],
);

export const igMinigamePlays = crmSchema.table(
  "ig_minigame_plays",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    minigameId: uuid("minigame_id").notNull().references(() => igMinigames.id, { onDelete: "cascade" }),
    seed: text("seed").notNull(),
    prizeKey: text("prize_key").notNull().default(""),
    result: jsonb("result").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    pointsAwarded: money("points_awarded").notNull().default("0"),
    bonusId: uuid("bonus_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_minigame_plays_idem").on(t.companyId, t.idempotencyKey),
    index("idx_ig_minigame_plays_player_time").on(t.playerId, desc(t.createdAt)),
  ],
);

export const igBonuses = crmSchema.table(
  "ig_bonuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    templateId: uuid("template_id").references(() => igBonusTemplates.id, { onDelete: "set null" }),
    grantId: text("grant_id").notNull(),
    bonusType: text("bonus_type").notNull().default("cashback"),
    status: text("status").$type<"issued" | "activated" | "wagering" | "completed" | "expired" | "cancelled">().notNull().default("issued"),
    amount: money("amount").notNull().default("0"),
    currency: text("currency").notNull().default("BRL"),
    wageringRequired: money("wagering_required").notNull().default("0"),
    wageringDone: money("wagering_done").notNull().default("0"),
    campaignRef: text("campaign_ref").notNull().default(""),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_bonuses_company_grant").on(t.companyId, t.grantId),
    index("idx_ig_bonuses_player_status").on(t.playerId, t.status),
    index("idx_ig_bonuses_expiry").on(t.status, t.expiresAt),
  ],
);

export const igJackpots = crmSchema.table(
  "ig_jackpots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    jackpotType: text("jackpot_type").$type<"progressive" | "fixed" | "network" | "local">().notNull().default("progressive"),
    tier: text("tier").notNull().default("major"),
    currency: text("currency").notNull().default("BRL"),
    balance: money("balance").notNull().default("0"),
    seedAmount: money("seed_amount").notNull().default("0"),
    fixedAmount: money("fixed_amount"),
    playerContributionPct: doublePrecision("player_contribution_pct").notNull().default(1),
    operatorContributionPct: doublePrecision("operator_contribution_pct").notNull().default(0),
    triggerProbability: doublePrecision("trigger_probability").notNull().default(0),
    minWinAmount: money("min_win_amount").notNull().default("0"),
    status: text("status").notNull().default("active"),
    displayObfuscation: boolean("display_obfuscation").notNull().default(false),
    jurisdictionLimits: jsonb("jurisdiction_limits").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_jackpots_company_status").on(t.companyId, t.status)],
);

export const igJackpotContributions = crmSchema.table(
  "ig_jackpot_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    jackpotId: uuid("jackpot_id").notNull().references(() => igJackpots.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").references(() => igPlayers.id, { onDelete: "set null" }),
    betId: text("bet_id").notNull(),
    amount: money("amount").notNull().default("0"),
    source: text("source").notNull().default("player"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_jackpot_contrib_bet").on(t.companyId, t.jackpotId, t.betId)],
);

export const igJackpotWins = crmSchema.table(
  "ig_jackpot_wins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    jackpotId: uuid("jackpot_id").notNull().references(() => igJackpots.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    amount: money("amount").notNull().default("0"),
    betId: text("bet_id").notNull().default(""),
    tier: text("tier").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_jackpot_wins_bet").on(t.companyId, t.jackpotId, t.betId)],
);

export const igAiModels = crmSchema.table(
  "ig_ai_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    modelKey: text("model_key").notNull(),
    version: text("version").notNull().default("1.0.0"),
    status: text("status").$type<"draft" | "active" | "archived" | "rolled_back">().notNull().default("active"),
    params: jsonb("params").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    metrics: jsonb("metrics").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_ig_ai_models").on(t.companyId, t.modelKey, t.version)],
);

export const igPlayerScores = crmSchema.table(
  "ig_player_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    modelKey: text("model_key").notNull(),
    modelVersion: text("model_version").notNull().default(""),
    score: doublePrecision("score").notNull().default(0),
    features: jsonb("features").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    explanations: jsonb("explanations").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_scores_player_model").on(t.playerId, t.modelKey, desc(t.createdAt))],
);

/* ------------------------------------------------- spec v2: inbox/interações/import (0017) */

export const igInboxMessages = crmSchema.table(
  "ig_inbox_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => igMessages.id, { onDelete: "set null" }),
    channel: text("channel").$type<"inbox" | "popup">().notNull().default("inbox"),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    ctaUrl: text("cta_url").notNull().default(""),
    ctaLabel: text("cta_label").notNull().default(""),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    isDismissed: boolean("is_dismissed").notNull().default(false),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    // spec 2.4.4 (migration 0019): config de pop-up
    position: text("position").notNull().default("bottom-right"),
    timerSeconds: integer("timer_seconds"),
    imageUrl: text("image_url").notNull().default(""),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ig_inbox_player_created").on(t.playerId, desc(t.createdAt)),
    index("idx_ig_inbox_company_created").on(t.companyId, desc(t.createdAt)),
  ],
);

/** Short links rastreáveis de SMS (spec 2.4.2, migration 0019). */
export const igShortLinks = crmSchema.table(
  "ig_short_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").notNull().references(() => igMessages.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    shortCode: text("short_code").notNull(),
    targetUrl: text("target_url").notNull(),
    clicks: integer("clicks").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ig_short_links_code").on(t.shortCode),
    index("idx_ig_short_links_message").on(t.messageId),
  ],
);

/** Banners dinâmicos por segmento/slot (spec 2.5, migration 0019). */
export const igBanners = crmSchema.table(
  "ig_banners",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slot: text("slot").notNull().default("home"),
    segmentId: uuid("segment_id").references(() => igSegments.id, { onDelete: "set null" }),
    title: text("title").notNull().default(""),
    subtitle: text("subtitle").notNull().default(""),
    imageUrl: text("image_url").notNull().default(""),
    linkUrl: text("link_url").notNull().default(""),
    backgroundColor: text("background_color").notNull().default(""),
    priority: integer("priority").notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ig_banners_company_slot").on(t.companyId, t.slot, t.isActive),
  ],
);

export type IgBannerRow = typeof igBanners.$inferSelect;
export type IgShortLinkRow = typeof igShortLinks.$inferSelect;

export const igMessageEvents = crmSchema.table(
  "ig_message_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").notNull().references(() => igMessages.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => igPlayers.id, { onDelete: "cascade" }),
    action: text("action").$type<"opened" | "clicked" | "delivered" | "read" | "dismissed" | "converted">().notNull(),
    amount: money("amount"),
    meta: jsonb("meta").$type<Json>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ig_message_events_message").on(t.messageId, desc(t.createdAt)),
    index("idx_ig_message_events_player").on(t.playerId, desc(t.createdAt)),
    index("idx_ig_message_events_company_action").on(t.companyId, t.action, desc(t.createdAt)),
  ],
);

export const igSegmentImports = crmSchema.table(
  "ig_segment_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    segmentId: uuid("segment_id").references(() => igSegments.id, { onDelete: "set null" }),
    status: text("status").$type<"queued" | "processing" | "completed" | "failed" | "expired">().notNull().default("queued"),
    totalRows: integer("total_rows").notNull().default(0),
    importedRows: integer("imported_rows").notNull().default(0),
    failedRows: integer("failed_rows").notNull().default(0),
    rows: jsonb("rows").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    errors: jsonb("errors").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ig_segment_imports_company").on(t.companyId, desc(t.createdAt))],
);

export type IgPlayerRow = typeof igPlayers.$inferSelect;
export type IgEventRow = typeof igEvents.$inferSelect;
export type IgJourneyRow = typeof igJourneys.$inferSelect;
export type IgBonusRow = typeof igBonuses.$inferSelect;
export type IgJackpotRow = typeof igJackpots.$inferSelect;
export type IgInboxRow = typeof igInboxMessages.$inferSelect;
export type IgMessageEventRow = typeof igMessageEvents.$inferSelect;
export type IgSegmentImportRow = typeof igSegmentImports.$inferSelect;

export type CxTicketRow = typeof cxTickets.$inferSelect;
export type CxArticleRow = typeof cxArticles.$inferSelect;
export type CxRoutingRuleRow = typeof cxRoutingRules.$inferSelect;
export type CxWorkflowRow = typeof cxWorkflows.$inferSelect;
export type CxSegmentRow = typeof cxSegments.$inferSelect;
export type CxJourneyRow = typeof cxJourneys.$inferSelect;

/* ===================================================================== */
/* Auditoria & Logs (migration 0012) — transversal a todos os módulos.   */
/* Trilha append-only com hash-chain; ver src/lib/audit/.                */
/* ===================================================================== */

export const AUDIT_ACTOR_TYPES = ["user", "api_key", "system", "webhook", "anonymous"] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const AUDIT_SOURCES = ["ui", "api", "webhook", "cron", "system", "script"] as const;
export type AuditSource = (typeof AUDIT_SOURCES)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error", "fatal"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const auditEvents = crmSchema.table(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    actorType: text("actor_type").$type<AuditActorType>().notNull().default("system"),
    actorId: text("actor_id"),
    actorLabel: text("actor_label"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    category: text("category").notNull().default("general"),
    entityType: text("entity_type").notNull().default(""),
    entityId: text("entity_id").notNull().default(""),
    summary: text("summary").notNull().default(""),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    source: text("source").$type<AuditSource>().notNull().default("system"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
    prevHash: text("prev_hash"),
    hash: text("hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_audit_events_hash").on(t.hash),
    index("idx_audit_events_created").on(desc(t.createdAt)),
    index("idx_audit_events_company_created").on(t.companyId, desc(t.createdAt)),
    index("idx_audit_events_actor_created").on(t.actorId, desc(t.createdAt)),
    index("idx_audit_events_action_created").on(t.action, desc(t.createdAt)),
    index("idx_audit_events_category_created").on(t.category, desc(t.createdAt)),
    index("idx_audit_events_entity").on(t.entityType, t.entityId, desc(t.createdAt)),
    index("idx_audit_events_request").on(t.requestId),
  ],
);

export const appLogs = crmSchema.table(
  "app_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    level: text("level").$type<LogLevel>().notNull().default("info"),
    module: text("module").notNull().default("app"),
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    error: text("error"),
    stack: text("stack"),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    userId: text("user_id"),
    requestId: text("request_id"),
    env: text("env").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_app_logs_created").on(desc(t.createdAt)),
    index("idx_app_logs_level_created").on(t.level, desc(t.createdAt)),
    index("idx_app_logs_module_created").on(t.module, desc(t.createdAt)),
    index("idx_app_logs_request").on(t.requestId),
    index("idx_app_logs_company_created").on(t.companyId, desc(t.createdAt)),
  ],
);

export const auditSettings = crmSchema.table(
  "audit_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    minLevel: text("min_level").$type<LogLevel>().notNull().default("info"),
    retentionDaysAudit: integer("retention_days_audit").notNull().default(365),
    retentionDaysLogs: integer("retention_days_logs").notNull().default(90),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_audit_settings_scope").on(sql`coalesce(${t.companyId}::text, '__platform__')`)],
);

export type AuditEventRow = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
export type AppLogRow = typeof appLogs.$inferSelect;
export type AuditSettingsRow = typeof auditSettings.$inferSelect;

/* ===================================================================== */
/* Listas — top de movimentação dos leads (migration 0018). Os membros    */
/* são calculados na hora sobre leads.metadata (mov_*); lead_lists guarda */
/* apenas as definições das listas salvas.                                 */
/* ===================================================================== */

export const leadLists = crmSchema.table(
  "lead_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    metric: text("metric").notNull().default("score_geral"),
    windowDays: integer("window_days"),
    filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_lead_lists_company").on(t.companyId, desc(t.createdAt))],
);

export type LeadListRow = typeof leadLists.$inferSelect;
