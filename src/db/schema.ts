import {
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
import { sql } from "drizzle-orm";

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
    index("idx_leads_company_status").on(t.companyId, t.status),
    index("idx_leads_metadata_gin").using("gin", t.metadata),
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

/* ------------------------------------------------------------------ tipos */

export interface Stage {
  key: string;
  label: string;
  color?: string;
}

export type CustomFieldType = "text" | "number" | "boolean" | "date" | "select";

export interface CustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  required?: boolean;
}

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type Niche = typeof niches.$inferSelect;
export type Company = typeof companies.$inferSelect;
export type LeadActivity = typeof leadActivities.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type User = typeof users.$inferSelect;

export const DEFAULT_STAGES: Stage[] = [
  { key: "novo", label: "Novo", color: "#2563eb" },
  { key: "contato", label: "Em contato", color: "#d97706" },
  { key: "qualificado", label: "Qualificado", color: "#38bdf8" },
  { key: "proposta", label: "Proposta", color: "#6366f1" },
  { key: "ganho", label: "Ganho", color: "#2563eb" },
  { key: "perdido", label: "Perdido", color: "#dc2626" },
];
