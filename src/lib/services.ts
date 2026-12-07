import { and, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  DEFAULT_STAGES,
  apiKeys,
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
import {
  slugify,
  type LeadCreateInput,
  type LeadListQuery,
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

async function findDuplicate(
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
  const rows = await db.select().from(companies).orderBy(companies.name);
  const links = await db.select().from(companyNiches);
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

export interface LeadListResult {
  items: Lead[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export async function listLeads(q: LeadListQuery): Promise<LeadListResult> {
  const conditions = [];
  if (q.company_id) conditions.push(eq(leads.companyId, q.company_id));
  if (q.niche_id) conditions.push(eq(leads.nicheId, q.niche_id));
  if (q.status) conditions.push(eq(leads.status, q.status));
  if (q.source) conditions.push(eq(leads.source, q.source));
  if (q.q) {
    const term = `%${q.q}%`;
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
  const where = conditions.length ? and(...conditions) : undefined;
  const offset = (q.page - 1) * q.limit;

  const [items, totalRows] = await Promise.all([
    db
      .select()
      .from(leads)
      .where(where)
      .orderBy(desc(leads.createdAt))
      .limit(q.limit)
      .offset(offset),
    db.select({ value: count() }).from(leads).where(where),
  ]);
  const total = totalRows[0]?.value ?? 0;
  return { items, total, page: q.page, limit: q.limit, pages: Math.max(1, Math.ceil(total / q.limit)) };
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
        metadata: { ...(existing.metadata ?? {}), ...(input.metadata ?? {}) },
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
    return { lead, action: "updated" };
  }

  try {
    const [lead] = await db
      .insert(leads)
      .values({ ...base, score: input.score ?? autoScore(input), metadata: input.metadata ?? {} })
      .returning();
    await recordActivity(lead.id, "created", "Lead criado", `Etapa inicial: ${lead.status} (origem: ${lead.source}).`, actor, {});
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
            metadata: { ...(raced.metadata ?? {}), ...(input.metadata ?? {}) },
            lastActivityAt: new Date(),
          })
          .where(eq(leads.id, raced.id))
          .returning();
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
      ...(patch.metadata !== undefined
        ? { metadata: { ...(current.metadata ?? {}), ...patch.metadata } }
        : {}),
      lastActivityAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, current.id))
    .returning();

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
  return lead;
}

export async function deleteLead(id: string): Promise<void> {
  const current = await getLead(id);
  await db.delete(leads).where(eq(leads.id, current.id));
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

export async function getStats(companyId?: string, nicheId?: string) {
  const scope = and(
    companyId ? eq(leads.companyId, companyId) : undefined,
    nicheId ? eq(leads.nicheId, nicheId) : undefined,
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(leads)
    .where(scope);
  const byStatusRows = await db
    .select({ status: leads.status, value: count() })
    .from(leads)
    .where(scope)
    .groupBy(leads.status);
  const byNicheRows = await db
    .select({ nicheId: leads.nicheId, value: count() })
    .from(leads)
    .where(scope)
    .groupBy(leads.nicheId);
  const recent = await db
    .select()
    .from(leads)
    .where(scope)
    .orderBy(desc(leads.createdAt))
    .limit(8);
  // Follow-ups vencidos/para hoje (metadata.follow_up_at, exceto etapas fechadas)
  const followUps = await db
    .select()
    .from(leads)
    .where(
      and(
        scope,
        sql`(${leads.metadata}->>'follow_up_at')::date <= CURRENT_DATE`,
        sql`${leads.status} NOT IN ('ganho', 'perdido')`,
      ),
    )
    .orderBy(sql`(${leads.metadata}->>'follow_up_at')::date ASC`)
    .limit(10);
  const recentActivities = await db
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
    .limit(8);

  const allNiches = await listNiches();
  const nicheName = new Map(allNiches.map((n) => [n.id, n.name]));
  const won = byStatusRows
    .filter((r) => ["ganho", "ativo", "primeiro_deposito", "atendido"].includes(r.status))
    .reduce((acc, r) => acc + r.value, 0);

  return {
    total,
    won,
    byStatus: byStatusRows,
    byNiche: byNicheRows.map((r) => ({
      nicheId: r.nicheId,
      name: nicheName.get(r.nicheId) ?? r.nicheId,
      value: r.value,
    })),
    recent,
    followUps,
    recentActivities,
  };
}

export async function touchApiKey(id: string) {
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, id));
}
