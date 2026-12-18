import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  DEFAULT_STAGES,
  apiKeys,
  campaigns,
  campaignDeliveries,
  chatConversations,
  chatMessages,
  companies,
  companyNiches,
  leadActivities,
  leads,
  niches,
  type Company,
  type Lead,
  type Niche,
} from "@/db/schema";
import { conflict, notFound, unprocessable } from "./errors";
import { dispatchLeadEvent } from "./integrations/automation-events";
import { assertCustomValues } from "./lead-fields";
import {
  dedupValues,
  extractCustomFields,
  normalizeTags,
  type DedupKeyStrategy,
} from "./leads-io";
import {
  slugify,
  type LeadCreateInput,
  type LeadPatchInput,
  type NicheCreateInput,
} from "./validators";

/* ===================================================================== */
/* Serializacao (API publica em snake_case)                               */
/* ===================================================================== */

export function nicheToApi(n: Niche) {
  return {
    id: n.id,
    slug: n.slug,
    name: n.name,
    description: n.description,
    color: n.color,
    stages: n.stages ?? [],
    custom_fields: n.customFields ?? [],
    is_active: n.isActive,
    created_at: n.createdAt,
    updated_at: n.updatedAt,
  };
}

export function companyToApi(c: Company, nicheIds: string[] = []) {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    legal_name: c.legalName,
    domain: c.domain,
    status: c.status,
    settings: c.settings ?? {},
    niche_ids: nicheIds,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  };
}

export function leadToApi(l: Lead) {
  return {
    id: l.id,
    company_id: l.companyId,
    niche_id: l.nicheId,
    name: l.name,
    document: l.document,
    cpf: l.cpf,
    email: l.email,
    phone: l.phone,
    status: l.status,
    source: l.source,
    score: l.score,
    assigned_to: l.assignedTo,
    notes: l.notes,
    metadata: l.metadata ?? {},
    // custom_fields = metadata sem chaves de sistema (tags, follow_up_at, optout*).
    custom_fields: extractCustomFields(l.metadata),
    last_activity_at: l.lastActivityAt,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
  };
}

/* ===================================================================== */
/* Helpers internos                                                       */
/* ===================================================================== */

function assertStage(niche: Niche, status?: string | null) {
  if (!status) return;
  const stages = niche.stages?.length ? niche.stages : DEFAULT_STAGES;
  if (!stages.some((s) => s.key === status)) {
    throw unprocessable(`Etapa "${status}" nao existe no funil do nicho ${niche.name}.`, {
      valid_stages: stages.map((s) => s.key),
    });
  }
}

function defaultStage(niche: Niche): string {
  return niche.stages?.[0]?.key ?? DEFAULT_STAGES[0].key;
}

/** Score automatico quando a integracao/UI nao informa um: contato completo + sinais de iGaming. */
export function autoScore(input: LeadCreateInput): number {
  let score = 0;
  if (input.email) score += 15;
  if (input.phone) score += 15;
  if (input.cpf) score += 20;
  if (input.document) score += 10;
  const meta = input.metadata ?? {};
  if (meta.primeiro_deposito === true || meta.primeiro_deposito === "true") score += 30;
  else if (meta.player_id) score += 10;
  return Math.min(100, score);
}

async function assertCompanyNicheLink(companyId: string, nicheId: string) {
  const links = await db
    .select({ nicheId: companyNiches.nicheId })
    .from(companyNiches)
    .where(eq(companyNiches.companyId, companyId));
  if (links.length > 0 && !links.some((l) => l.nicheId === nicheId)) {
    throw unprocessable("Este nicho nao esta vinculado a empresa informada.");
  }
}

async function recordActivity(
  leadId: string,
  type: string,
  title: string,
  description?: string | null,
  actor = "system",
  payload: Record<string, unknown> = {},
) {
  await db.insert(leadActivities).values({ leadId, type, title, description, actor, payload });
  await db
    .update(leads)
    .set({ lastActivityAt: new Date() })
    .where(eq(leads.id, leadId));
}

export async function findDuplicate(
  companyId: string,
  keys: { cpf?: string | null; email?: string | null; document?: string | null },
  excludeId?: string,
): Promise<Lead | undefined> {
  const conditions = [];
  if (keys.cpf) conditions.push(and(eq(leads.companyId, companyId), eq(leads.cpf, keys.cpf)));
  if (keys.document)
    conditions.push(and(eq(leads.companyId, companyId), eq(leads.document, keys.document)));
  if (keys.email)
    conditions.push(
      and(eq(leads.companyId, companyId), sql`lower(${leads.email}) = lower(${keys.email})`),
    );
  if (conditions.length === 0) return undefined;

  const rows = await db
    .select()
    .from(leads)
    .where(and(or(...conditions), excludeId ? sql`${leads.id} <> ${excludeId}` : undefined))
    .limit(1);
  return rows[0];
}

/**
 * Busca de duplicado por estrategia (importacao/webhook): auto (cpf/email/
 * documento), email, phone (E.164), cpf, document, external_id
 * (metadata.external_id) ou email+phone (qualquer uma casa).
 */
export async function findLeadByDedup(
  companyId: string,
  strategy: DedupKeyStrategy,
  lead: {
    email?: unknown;
    phone?: unknown;
    cpf?: unknown;
    document?: unknown;
    metadata?: Record<string, unknown> | null;
  },
  excludeId?: string,
): Promise<Lead | undefined> {
  const v = dedupValues(strategy, lead);
  const conditions = [];
  if (v.email) {
    conditions.push(sql`lower(${leads.email}) = lower(${v.email})`);
  }
  if (v.phone) {
    conditions.push(eq(leads.phone, v.phone));
  }
  if (v.cpf) conditions.push(eq(leads.cpf, v.cpf));
  if (v.document) conditions.push(eq(leads.document, v.document));
  if (v.externalId) {
    conditions.push(sql`${leads.metadata}->>'external_id' = ${v.externalId}`);
  }
  if (conditions.length === 0) return undefined;
  const rows = await db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.companyId, companyId),
        or(...conditions),
        excludeId ? sql`${leads.id} <> ${excludeId}` : undefined,
      ),
    )
    .limit(1);
  return rows[0];
}

/* Cache curto de COUNT(*) da listagem (TTL 15s por conjunto de filtros).
   Evita COUNT caro em paginacao repetida; invalidado em qualquer escrita. */
const leadCountCache = new Map<string, { total: number; expires: number }>();
const LEAD_COUNT_TTL_MS = 15_000;
export function invalidateLeadCountCache() {
  leadCountCache.clear();
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/* ===================================================================== */
/* Nichos                                                                 */
/* ===================================================================== */

export async function listNiches() {
  return db.select().from(niches).orderBy(niches.name);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID_RE.test(v);

export async function getNiche(idOrSlug: string): Promise<Niche> {
  const rows = await db
    .select()
    .from(niches)
    .where(
      isUuid(idOrSlug)
        ? or(eq(niches.id, idOrSlug), eq(niches.slug, idOrSlug))
        : eq(niches.slug, idOrSlug),
    )
    .limit(1);
  if (!rows[0]) throw notFound("Nicho");
  return rows[0];
}

export async function createNiche(input: NicheCreateInput): Promise<Niche> {
  const slug = input.slug ?? slugify(input.name);
  const existing = await db.select({ id: niches.id }).from(niches).where(eq(niches.slug, slug));
  if (existing[0]) throw conflict(`Ja existe um nicho com o slug "${slug}".`);

  const [row] = await db
    .insert(niches)
    .values({
      slug,
      name: input.name,
      description: input.description ?? null,
      color: input.color ?? "#2563eb",
      stages: input.stages ?? DEFAULT_STAGES,
      customFields: input.custom_fields ?? [],
      isActive: input.is_active ?? true,
    })
    .returning();
  return row;
}

export async function updateNiche(id: string, patch: Record<string, unknown>): Promise<Niche> {
  const current = await getNiche(id);
  if (patch.slug && patch.slug !== current.slug) {
    const clash = await db
      .select({ id: niches.id })
      .from(niches)
      .where(eq(niches.slug, patch.slug as string));
    if (clash[0]) throw conflict(`Slug "${patch.slug}" ja esta em uso.`);
  }
  const [row] = await db
    .update(niches)
    .set({
      ...(patch.name !== undefined ? { name: patch.name as string } : {}),
      ...(patch.slug !== undefined ? { slug: patch.slug as string } : {}),
      ...(patch.description !== undefined ? { description: patch.description as string | null } : {}),
      ...(patch.color !== undefined ? { color: patch.color as string } : {}),
      ...(patch.stages !== undefined ? { stages: patch.stages as Niche["stages"] } : {}),
      ...(patch.custom_fields !== undefined
        ? { customFields: patch.custom_fields as Niche["customFields"] }
        : {}),
      ...(patch.is_active !== undefined ? { isActive: patch.is_active as boolean } : {}),
      updatedAt: new Date(),
    })
    .where(eq(niches.id, current.id))
    .returning();
  return row;
}

export async function deleteNiche(id: string): Promise<void> {
  const current = await getNiche(id);
  const [{ value }] = await db
    .select({ value: count() })
    .from(leads)
    .where(eq(leads.nicheId, current.id));
  if (value > 0)
    throw conflict("Nicho possui leads e nao pode ser excluido. Desative-o (is_active=false).");
  await db.delete(niches).where(eq(niches.id, current.id));
}

/* ===================================================================== */
/* Empresas                                                               */
/* ===================================================================== */

export async function listCompanies() {
  const [rows, links] = await Promise.all([
    db.select().from(companies).orderBy(companies.name),
    db.select().from(companyNiches),
  ]);
  const byCompany = new Map<string, string[]>();
  for (const l of links) {
    byCompany.set(l.companyId, [...(byCompany.get(l.companyId) ?? []), l.nicheId]);
  }
  return rows.map((c) => ({ company: c, nicheIds: byCompany.get(c.id) ?? [] }));
}

export async function getCompany(idOrSlug: string): Promise<Company> {
  const rows = await db
    .select()
    .from(companies)
    .where(
      isUuid(idOrSlug)
        ? or(eq(companies.id, idOrSlug), eq(companies.slug, idOrSlug))
        : eq(companies.slug, idOrSlug),
    )
    .limit(1);
  if (!rows[0]) throw notFound("Empresa");
  return rows[0];
}

export async function createCompany(input: {
  name: string;
  slug?: string;
  legal_name?: string | null;
  domain?: string | null;
  status?: string;
  niche_ids?: string[];
}): Promise<{ company: Company; nicheIds: string[] }> {
  const slug = input.slug ?? slugify(input.name);
  const existing = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.slug, slug));
  if (existing[0]) throw conflict(`Ja existe uma empresa com o slug "${slug}".`);

  return db.transaction(async (tx) => {
    const [company] = await tx
      .insert(companies)
      .values({
        slug,
        name: input.name,
        legalName: input.legal_name ?? null,
        domain: input.domain ?? null,
        status: input.status ?? "active",
      })
      .returning();
    const nicheIds = [...new Set(input.niche_ids ?? [])];
    for (const nicheId of nicheIds) {
      await tx.insert(companyNiches).values({ companyId: company.id, nicheId });
    }
    return { company, nicheIds };
  });
}

export async function updateCompany(
  id: string,
  patch: {
    name?: string;
    slug?: string;
    legal_name?: string | null;
    domain?: string | null;
    status?: string;
    niche_ids?: string[];
  },
): Promise<{ company: Company; nicheIds: string[] }> {
  const current = await getCompany(id);
  if (patch.slug && patch.slug !== current.slug) {
    const clash = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.slug, patch.slug));
    if (clash[0]) throw conflict(`Slug "${patch.slug}" ja esta em uso.`);
  }

  const [company] = await db
    .update(companies)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
      ...(patch.legal_name !== undefined ? { legalName: patch.legal_name } : {}),
      ...(patch.domain !== undefined ? { domain: patch.domain } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: new Date(),
    })
    .where(eq(companies.id, current.id))
    .returning();

  let nicheIds: string[];
  if (patch.niche_ids !== undefined) {
    nicheIds = [...new Set(patch.niche_ids)];
    await db.transaction(async (tx) => {
      await tx.delete(companyNiches).where(eq(companyNiches.companyId, current.id));
      for (const nicheId of nicheIds) {
        await tx.insert(companyNiches).values({ companyId: current.id, nicheId });
      }
    });
  } else {
    const links = await db
      .select({ nicheId: companyNiches.nicheId })
      .from(companyNiches)
      .where(eq(companyNiches.companyId, current.id));
    nicheIds = links.map((l) => l.nicheId);
  }
  return { company, nicheIds };
}

export async function deleteCompany(id: string): Promise<void> {
  const current = await getCompany(id);
  const [{ value }] = await db
    .select({ value: count() })
    .from(leads)
    .where(eq(leads.companyId, current.id));
  if (value > 0)
    throw conflict("Empresa possui leads e nao pode ser excluida. Pause-a (status=paused).");
  await db.delete(companies).where(eq(companies.id, current.id));
}

/* ===================================================================== */
/* Leads                                                                  */
/* ===================================================================== */

export interface LeadListParams {
  q?: string;
  company_id?: string;
  niche_id?: string;
  status?: string;
  source?: string;
  /** Filtro por tag (metadata.tags, case-insensitive). */
  tag?: string;
  /** Filtros por campo dinamico: { key: valor exato em custom_fields }. */
  custom_filters?: Record<string, string>;
  page?: number;
  limit?: number;
  sort?: "created_at" | "updated_at" | "last_activity_at" | "name" | "email" | "score" | "status";
  order?: "asc" | "desc";
  created_from?: string;
  created_to?: string;
  /** Cursor opaco (created_at+id); quando presente, page e ignorado. */
  cursor?: string;
}

export interface LeadListResult {
  items: Lead[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  next_cursor?: string | null;
}

const SORT_COLUMNS = {
  created_at: leads.createdAt,
  updated_at: leads.updatedAt,
  last_activity_at: leads.lastActivityAt,
  name: leads.name,
  email: leads.email,
  score: leads.score,
  status: leads.status,
} as const;

const DEFAULT_SORT_ORDER: Record<string, "asc" | "desc"> = {
  created_at: "desc",
  updated_at: "desc",
  last_activity_at: "desc",
  name: "asc",
  email: "asc",
  score: "desc",
  status: "asc",
};

export function encodeLeadCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ v: createdAt.toISOString(), id }), "utf8").toString("base64url");
}

export function decodeLeadCursor(cursor: string): { v: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { v?: unknown; id?: unknown };
    if (typeof parsed.v !== "string" || typeof parsed.id !== "string") return null;
    if (Number.isNaN(new Date(parsed.v).getTime())) return null;
    return { v: parsed.v, id: parsed.id };
  } catch {
    return null;
  }
}

function parseListDate(value: string | undefined, field: string): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw unprocessable(`Filtro ${field} invalido (use ISO, ex.: 2026-01-01).`);
  return d;
}

export async function listLeads(params: LeadListParams): Promise<LeadListResult> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(10000, Math.max(1, params.limit ?? 50));
  const sort = params.sort ?? "created_at";
  const order = params.order ?? DEFAULT_SORT_ORDER[sort] ?? "desc";
  const sortColumn = SORT_COLUMNS[sort] ?? leads.createdAt;
  const dir = order === "desc" ? desc : asc;

  const conditions = [];
  if (params.company_id) conditions.push(eq(leads.companyId, params.company_id));
  if (params.niche_id) conditions.push(eq(leads.nicheId, params.niche_id));
  if (params.status) conditions.push(eq(leads.status, params.status));
  if (params.source) conditions.push(eq(leads.source, params.source));
  if (params.q) {
    const term = `%${params.q}%`;
    conditions.push(
      or(
        ilike(leads.name, term),
        ilike(leads.email, term),
        ilike(leads.phone, term),
        ilike(leads.cpf, term),
        ilike(leads.document, term),
      ),
    );
  }
  if (params.tag) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(coalesce(${leads.metadata}->'tags', '[]'::jsonb)) AS t(v)
        WHERE lower(t.v) = lower(${params.tag})
      )`,
    );
  }
  for (const [key, value] of Object.entries(params.custom_filters ?? {})) {
    if (value) conditions.push(sql`${leads.metadata}->>${key} = ${value}`);
  }
  const from = parseListDate(params.created_from, "created_from");
  const to = parseListDate(params.created_to, "created_to");
  if (from) conditions.push(sql`${leads.createdAt} >= ${from}`);
  if (to) conditions.push(sql`${leads.createdAt} <= ${to}`);

  const where = conditions.length ? and(...conditions) : undefined;

  // COUNT cacheado por filtros (TTL curto; invalidado em escritas).
  const cacheKey = JSON.stringify([
    params.company_id ?? "",
    params.niche_id ?? "",
    params.status ?? "",
    params.source ?? "",
    params.q ?? "",
    params.tag ?? "",
    params.custom_filters ?? {},
    params.created_from ?? "",
    params.created_to ?? "",
  ]);
  const cached = leadCountCache.get(cacheKey);
  let total: number;
  if (cached && cached.expires > Date.now()) {
    total = cached.total;
  } else {
    const [totalRows] = await db.select({ value: count() }).from(leads).where(where);
    total = totalRows?.value ?? 0;
    leadCountCache.set(cacheKey, { total, expires: Date.now() + LEAD_COUNT_TTL_MS });
  }
  const pages = Math.max(1, Math.ceil(total / limit));

  // Modo cursor (sort=created_at): busca limit+1 p/ saber se ha proxima pagina.
  const cursor = params.cursor ? decodeLeadCursor(params.cursor) : null;
  if (params.cursor && !cursor) throw unprocessable("Cursor invalido.");
  if (cursor) {
    const cmp = order === "desc" ? "<" : ">";
    const cursorCond = sql`(${leads.createdAt}, ${leads.id}) ${sql.raw(cmp)} (${cursor.v}::timestamptz, ${cursor.id}::uuid)`;
    const rows = await db
      .select()
      .from(leads)
      .where(where ? and(where, cursorCond) : cursorCond)
      .orderBy(dir(leads.createdAt), dir(leads.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items,
      total,
      page,
      limit,
      pages,
      next_cursor: rows.length > limit && last ? encodeLeadCursor(last.createdAt, last.id) : null,
    };
  }

  const offset = (page - 1) * limit;
  const items = await db
    .select()
    .from(leads)
    .where(where)
    .orderBy(dir(sortColumn), dir(leads.id))
    .limit(limit)
    .offset(offset);
  return { items, total, page, limit, pages, next_cursor: null };
}

export async function getLead(id: string): Promise<Lead> {
  if (!isUuid(id)) throw notFound("Lead");
  const rows = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  if (!rows[0]) throw notFound("Lead");
  return rows[0];
}

export async function getLeadDetail(id: string) {
  const lead = await getLead(id);
  const [companyRows, nicheRows] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, lead.companyId)).limit(1),
    db.select().from(niches).where(eq(niches.id, lead.nicheId)).limit(1),
  ]);
  return { lead, company: companyRows[0], niche: nicheRows[0] };
}

export async function listLeadActivities(leadId: string, limit = 100) {
  return db
    .select()
    .from(leadActivities)
    .where(eq(leadActivities.leadId, leadId))
    .orderBy(desc(leadActivities.createdAt))
    .limit(limit);
}

/** Comunicacoes enviadas ao lead por campanhas (e-mail, WhatsApp, SMS, Telegram, voz). */
export async function listCampaignDeliveriesForLead(leadId: string) {
  return db
    .select({
      id: campaignDeliveries.id,
      campaignId: campaignDeliveries.campaignId,
      campaignName: campaigns.name,
      channel: campaignDeliveries.channel,
      recipient: campaignDeliveries.recipient,
      status: campaignDeliveries.status,
      sentAt: campaignDeliveries.sentAt,
      createdAt: campaignDeliveries.createdAt,
    })
    .from(campaignDeliveries)
    .leftJoin(campaigns, eq(campaignDeliveries.campaignId, campaigns.id))
    .where(eq(campaignDeliveries.leadId, leadId))
    .orderBy(asc(campaignDeliveries.createdAt));
}

/** Interacoes de chat do lead: conversas e mensagens (entrada/saida). */
export async function listChatInteractionsForLead(leadId: string) {
  const conversations = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.leadId, leadId))
    .orderBy(asc(chatConversations.createdAt));

  const convIds = conversations.map((c) => c.id);
  let messages: Array<{
    id: string;
    conversationId: string;
    role: string;
    content: string;
    channel: string | null;
    createdAt: Date;
  }> = [];
  if (convIds.length) {
    messages = await db
      .select({
        id: chatMessages.id,
        conversationId: chatMessages.conversationId,
        role: chatMessages.role,
        content: chatMessages.content,
        channel: chatMessages.channel,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .where(inArray(chatMessages.conversationId, convIds))
      .orderBy(asc(chatMessages.createdAt));
  }

  return { conversations, messages };
}

/**
 * Cria ou atualiza (upsert) um lead deduplicando por cpf/email/documento
 * dentro da empresa. Usado pela integracao externa e pela UI.
 */
export async function upsertLead(
  input: LeadCreateInput,
  actor = "api",
): Promise<{ lead: Lead; action: "created" | "updated" }> {
  const company = await getCompany(input.company_id);
  const niche = await getNiche(input.niche_id);
  await assertCompanyNicheLink(company.id, niche.id);
  assertStage(niche, input.status ?? null);

  const keys = { cpf: input.cpf ?? null, email: input.email ?? null, document: input.document ?? null };
  const existing = await findDuplicate(company.id, keys);

  // Metadata de entrada: tags normalizadas + validacao/coercao pelos campos dinamicos.
  const incomingMeta: Record<string, unknown> = { ...(input.metadata ?? {}) };
  if ("tags" in incomingMeta) incomingMeta.tags = normalizeTags(incomingMeta.tags);
  const mergeMetadata = async (
    base: Record<string, unknown> | null | undefined,
    mode: "create" | "update",
    excludeLeadId?: string,
  ): Promise<Record<string, unknown>> => {
    const coerced = await assertCustomValues({
      nicheId: niche.id,
      companyId: company.id,
      values: incomingMeta,
      mode,
      excludeLeadId,
    });
    return { ...(base ?? {}), ...incomingMeta, ...coerced };
  };

  const base = {
    companyId: company.id,
    nicheId: niche.id,
    name: input.name,
    document: input.document ?? null,
    cpf: input.cpf ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    status: input.status ?? defaultStage(niche),
    source: input.source ?? actor,
    assignedTo: input.assigned_to ?? null,
    notes: input.notes ?? null,
  };

  if (existing) {
    const [lead] = await db
      .update(leads)
      .set({
        ...base,
        score: input.score ?? existing.score,
        metadata: await mergeMetadata(existing.metadata, "update", existing.id),
        lastActivityAt: new Date(),
      })
      .where(eq(leads.id, existing.id))
      .returning();
    await recordActivity(
      lead.id,
      "api_upsert",
      "Lead atualizado via integracao (deduplicacao)",
      `Chave de deduplicacao: ${keys.cpf ? "cpf" : keys.email ? "email" : "documento"}.`,
      actor,
      { matched_by: keys.cpf ? "cpf" : keys.email ? "email" : "documento" },
    );
    invalidateLeadCountCache();
    // Best-effort p/ Zapier/n8n da empresa — nunca trava o upsert.
    void dispatchLeadEvent(lead, "lead.updated", actor);
    return { lead, action: "updated" };
  }

  const createMetadata = await mergeMetadata({}, "create");
  try {
    const [lead] = await db
      .insert(leads)
      .values({ ...base, score: input.score ?? autoScore(input), metadata: createMetadata })
      .returning();
    await recordActivity(lead.id, "created", "Lead criado", `Etapa inicial: ${lead.status} (origem: ${lead.source}).`, actor, {});
    invalidateLeadCountCache();
    // Best-effort p/ Zapier/n8n da empresa — nunca trava a criação.
    void dispatchLeadEvent(lead, "lead.created", actor);
    return { lead, action: "created" };
  } catch (err) {
    // Corrida: outro request criou o mesmo lead primeiro (indice unico parcial).
    if (isUniqueViolation(err)) {
      const raced = await findDuplicate(company.id, keys);
      if (raced) {
        const [lead] = await db
          .update(leads)
          .set({
            ...base,
            score: input.score ?? raced.score,
            metadata: await mergeMetadata(raced.metadata, "update", raced.id),
            lastActivityAt: new Date(),
          })
          .where(eq(leads.id, raced.id))
          .returning();
        invalidateLeadCountCache();
        void dispatchLeadEvent(lead, "lead.updated", actor);
        return { lead, action: "updated" };
      }
    }
    throw err;
  }
}

export async function updateLead(
  id: string,
  patch: LeadPatchInput,
  actor = "ui",
): Promise<Lead> {
  const current = await getLead(id);
  const companyId = patch.company_id ?? current.companyId;
  const nicheId = patch.niche_id ?? current.nicheId;

  if (patch.company_id || patch.niche_id) {
    const niche = await getNiche(nicheId);
    await assertCompanyNicheLink(companyId, niche.id);
    assertStage(niche, patch.status ?? current.status);
  } else if (patch.status) {
    const niche = await getNiche(current.nicheId);
    assertStage(niche, patch.status);
  }

  const dup = await findDuplicate(
    companyId,
    {
      cpf: patch.cpf !== undefined ? patch.cpf : current.cpf,
      email: patch.email !== undefined ? patch.email : current.email,
      document: patch.document !== undefined ? patch.document : current.document,
    },
    current.id,
  );
  if (dup) {
    throw conflict("Ja existe outro lead nesta empresa com o mesmo cpf/email/documento.", {
      duplicate_lead_id: dup.id,
    });
  }

  // Campos dinamicos: valida/coerce as chaves enviadas no patch de metadata.
  let mergedMetadata: Record<string, unknown> | undefined;
  if (patch.metadata !== undefined) {
    const coerced = await assertCustomValues({
      nicheId,
      companyId,
      values: patch.metadata,
      mode: "update",
      excludeLeadId: current.id,
    });
    mergedMetadata = { ...(current.metadata ?? {}), ...patch.metadata, ...coerced };
    if ("tags" in patch.metadata) mergedMetadata.tags = normalizeTags(patch.metadata.tags);
  }

  const [lead] = await db
    .update(leads)
    .set({
      ...(patch.company_id !== undefined ? { companyId } : {}),
      ...(patch.niche_id !== undefined ? { nicheId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.document !== undefined ? { document: patch.document } : {}),
      ...(patch.cpf !== undefined ? { cpf: patch.cpf } : {}),
      ...(patch.email !== undefined ? { email: patch.email } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.source !== undefined ? { source: patch.source } : {}),
      ...(patch.score !== undefined ? { score: patch.score } : {}),
      ...(patch.assigned_to !== undefined ? { assignedTo: patch.assigned_to } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
      lastActivityAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, current.id))
    .returning();
  invalidateLeadCountCache();

  if (patch.status && patch.status !== current.status) {
    await recordActivity(
      lead.id,
      "status_changed",
      `Etapa alterada: ${current.status} -> ${patch.status}`,
      null,
      actor,
      { from: current.status, to: patch.status },
    );
  } else {
    await recordActivity(lead.id, "updated", "Lead atualizado", null, actor, {});
  }
  // Best-effort p/ Zapier/n8n da empresa — nunca trava a atualização.
  void dispatchLeadEvent(lead, "lead.updated", actor);
  return lead;
}

export async function deleteLead(id: string): Promise<void> {
  const current = await getLead(id);
  await db.delete(leads).where(eq(leads.id, current.id));
  invalidateLeadCountCache();
}

/** Nota livre na timeline do lead. */
export async function addLeadNote(id: string, note: string, actor = "ui"): Promise<Lead> {
  const lead = await getLead(id);
  await recordActivity(lead.id, "note", "Nota adicionada", note, actor, {});
  return lead;
}

/* ===================================================================== */
/* Dashboard / stats                                                      */
/* ===================================================================== */

const WON_STATUSES = ["ganho", "ativo", "primeiro_deposito", "atendido"];

export async function getStats(companyId?: string, nicheId?: string) {
  const scope = and(
    companyId ? eq(leads.companyId, companyId) : undefined,
    nicheId ? eq(leads.nicheId, nicheId) : undefined,
  );
  // ponytail: um unico scan agrupado (status x nicho) deriva total/won/por-status/
  // por-nicho em memoria — com milhoes de leads, 3 scans sequenciais estouravam o
  // timeout do dashboard (500). Cache de agregados so se o scan medido voltar a doer.
  const [grouped, recent, followUps, recentActivities, allNiches] = await Promise.all([
    db
      .select({ status: leads.status, nicheId: leads.nicheId, value: count() })
      .from(leads)
      .where(scope)
      .groupBy(leads.status, leads.nicheId),
    db.select().from(leads).where(scope).orderBy(desc(leads.createdAt)).limit(8),
    // Follow-ups vencidos/para hoje (metadata.follow_up_at, exceto etapas fechadas).
    // Sem cast ::date: um valor invalido importado derrubava o dashboard inteiro.
    // Comparacao textual ISO (aaaa-mm-dd...) < amanha atende e casa com o indice
    // parcial idx_leads_follow_up_at (migration 0013).
    db
      .select()
      .from(leads)
      .where(
        and(
          scope,
          sql`${leads.metadata} ? 'follow_up_at'`,
          sql`(${leads.metadata}->>'follow_up_at') ~ '^\d{4}-\d{2}-\d{2}'`,
          sql`(${leads.metadata}->>'follow_up_at') < (CURRENT_DATE + 1)::text`,
          sql`${leads.status} NOT IN ('ganho', 'perdido')`,
        ),
      )
      .orderBy(sql`(${leads.metadata}->>'follow_up_at') ASC`)
      .limit(10),
    db
      .select({
        id: leadActivities.id,
        type: leadActivities.type,
        title: leadActivities.title,
        description: leadActivities.description,
        actor: leadActivities.actor,
        createdAt: leadActivities.createdAt,
        leadId: leads.id,
        leadName: leads.name,
      })
      .from(leadActivities)
      .innerJoin(leads, eq(leadActivities.leadId, leads.id))
      .where(scope)
      .orderBy(desc(leadActivities.createdAt))
      .limit(8),
    listNiches(),
  ]);

  const nicheName = new Map(allNiches.map((n) => [n.id, n.name]));
  let total = 0;
  let won = 0;
  const byStatus = new Map<string, number>();
  const byNiche = new Map<string, number>();
  for (const r of grouped) {
    total += r.value;
    if (WON_STATUSES.includes(r.status)) won += r.value;
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + r.value);
    byNiche.set(r.nicheId, (byNiche.get(r.nicheId) ?? 0) + r.value);
  }

  return {
    total,
    won,
    byStatus: [...byStatus].map(([status, value]) => ({ status, value })),
    byNiche: [...byNiche].map(([id, value]) => ({
      nicheId: id,
      name: nicheName.get(id) ?? id,
      value,
    })),
    recent,
    followUps,
    recentActivities,
  };
}

export async function touchApiKey(id: string) {
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, id));
}
