"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { companies as companiesTable, niches as nichesTable, type CustomField } from "@/db/schema";
import { requireRole } from "@/lib/current-user";
import { listEffectiveLeadFields } from "@/lib/lead-fields";
import { AppError } from "@/lib/errors";
import { errorMessage, formStateFromError, type FormState } from "@/lib/form-state";
import {
  addLeadNote,
  createCompany,
  createNiche,
  deleteCompany,
  deleteLead,
  deleteNiche,
  findDuplicate,
  getLead,
  getNiche,
  updateCompany,
  updateLead,
  updateNiche,
  upsertLead,
} from "@/lib/services";
import {
  companyCreateSchema,
  companyPatchSchema,
  leadCreateSchema,
  leadPatchSchema,
  nicheCreateSchema,
  nichePatchSchema,
  slugify,
  type LeadCreateInput,
} from "@/lib/validators";

function isRedirectError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "digest" in err &&
      String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT"),
  );
}

function rethrowRedirect(err: unknown): never {
  if (
    err &&
    typeof err === "object" &&
    "digest" in err &&
    String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")
  ) {
    throw err;
  }
  throw err;
}

function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  const s = typeof v === "string" ? v.trim() : null;
  return s ? s : undefined;
}

function revalidateLeadPaths(leadId?: string) {
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  revalidatePath("/dashboard");
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

/* ------------------------------------------------------------------ leads */

function coerceByType(def: CustomField, raw: string | null): unknown {
  if (def.type === "boolean") return raw === "true" || raw === "on";
  if (raw === null || raw === "") return undefined;
  if (def.type === "number") {
    const n = Number(raw.replace(",", "."));
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

async function parseLeadForm(fd: FormData): Promise<LeadCreateInput> {
  const nicheId = str(fd, "niche_id") ?? "";
  let defs: CustomField[] = [];
  if (nicheId) {
    try {
      // Schema efetivo: lead_fields (nicho+empresa) mesclado com o legado do nicho.
      defs = await listEffectiveLeadFields(nicheId, str(fd, "company_id") ?? null);
    } catch {
      defs = [];
    }
  }

  const metadata: Record<string, unknown> = {};
  for (const def of defs) {
    const fieldName = `metadata_${def.key}`;
    if (def.type === "multiselect") {
      const all = fd.getAll(fieldName).filter((v): v is string => typeof v === "string" && v !== "");
      if (all.length > 0) metadata[def.key] = all;
      continue;
    }
    const value = coerceByType(def, fd.get(fieldName) as string | null);
    if (value !== undefined) metadata[def.key] = value;
  }
  // Chaves extras enviadas pelo formulario (metadata_*) sem definicao no nicho
  for (const [key, value] of fd.entries()) {
    if (!key.startsWith("metadata_") || typeof value !== "string") continue;
    const metaKey = key.slice("metadata_".length);
    if (defs.some((d) => d.key === metaKey)) continue;
    if (value === "") continue;
    metadata[metaKey] = value === "true" ? true : value === "false" ? false : value;
  }

  return leadCreateSchema.parse({
    company_id: str(fd, "company_id"),
    niche_id: str(fd, "niche_id"),
    name: str(fd, "name"),
    document: str(fd, "document"),
    cpf: str(fd, "cpf"),
    email: str(fd, "email"),
    phone: str(fd, "phone"),
    status: str(fd, "status"),
    source: str(fd, "source") ?? "manual",
    score: str(fd, "score") && Number(str(fd, "score")) > 0 ? Number(str(fd, "score")) : undefined,
    assigned_to: str(fd, "assigned_to"),
    notes: str(fd, "notes"),
    metadata,
  });
}

export async function createLeadAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin", "operator"]);
    const input = await parseLeadForm(fd);
    const { lead } = await upsertLead(input, "ui");
    revalidateLeadPaths(lead.id);
    redirect(`/leads/${lead.id}?created=1`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function updateLeadAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin", "operator"]);
    const id = str(fd, "lead_id");
    if (!id) return { error: "Lead nao identificado." };
    const input = await leadPatchSchema.parse({
      ...(await parseLeadForm(fd)),
    });
    await updateLead(id, input, "ui");
    revalidateLeadPaths(id);
    redirect(`/leads/${id}?updated=1`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

/** Usada pelo pipeline (kanban drag & drop). */
export async function updateLeadStatusAction(
  leadId: string,
  status: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(["admin", "operator"]);
    await updateLead(leadId, { status }, "ui:pipeline");
    revalidateLeadPaths(leadId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/** Form rapido de troca de etapa na pagina do lead. */
export async function updateLeadStatusFormAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin", "operator"]);
    const id = str(fd, "lead_id");
    const status = str(fd, "status");
    if (!id || !status) return { error: "Selecione a etapa." };
    await updateLead(id, { status }, "ui");
    revalidateLeadPaths(id);
    redirect(`/leads/${id}?updated=1`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function deleteLeadAction(fd: FormData): Promise<void> {
  const id = str(fd, "lead_id");
  if (!id) redirect("/leads");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirect(`/leads/${id}?error=${encodeURIComponent("Sem permissão para excluir leads.")}`);
  try {
    await deleteLead(id);
  } catch (err) {
    redirect(`/leads/${id}?error=${encodeURIComponent(errorMessage(err))}`);
  }
  revalidateLeadPaths();
  redirect("/leads");
}

/* ----------------------------------------------------------------- niches */

function parseStages(raw: string | undefined): { key: string; label: string; color?: string }[] {
  if (!raw) return [];
  return raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [key, label, color] = line.split("|").map((s) => s.trim());
      const k = (key || label || "").toLowerCase().replace(/\s+/g, "_");
      return { key: k, label: label || key, ...(color ? { color } : {}) };
    })
    .filter((s) => s.key);
}

function parseCustomFieldsJson(raw: string | undefined) {
  if (!raw?.trim()) return [];
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new AppError(422, "invalid_custom_fields", "Os campos do lead (modo avançado) não são um JSON válido. Confira a sintaxe ou volte ao modo visual.");
  }
}

/** JSON enviado pelos editores visuais (stages_json / custom_fields_builder_json). */
function parseJsonArray(raw: string, code: string, label: string): unknown[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error("not-array");
    return parsed;
  } catch {
    throw new AppError(422, code, `Não foi possível ler ${label}. Volte e confira os dados antes de salvar.`);
  }
}

function nicheBodyFromForm(fd: FormData) {
  const stagesJson = str(fd, "stages_json");
  const builderJson = str(fd, "custom_fields_builder_json");
  return {
    name: str(fd, "name"),
    slug: str(fd, "slug"),
    description: str(fd, "description"),
    color: str(fd, "color"),
    // Visual (JSON) tem precedência; texto puro e o caminho legado/modo avancado.
    stages: stagesJson ? parseJsonArray(stagesJson, "invalid_stages", "as etapas do funil") : parseStages(str(fd, "stages_text")),
    custom_fields: builderJson
      ? parseJsonArray(builderJson, "invalid_custom_fields", "os campos do lead")
      : parseCustomFieldsJson(str(fd, "custom_fields_json")),
    is_active: fd.get("is_active") === "true",
  };
}

export async function createNicheAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin"]);
    const input = nicheCreateSchema.parse(nicheBodyFromForm(fd));
    await createNiche(input);
    revalidatePath("/niches");
    revalidatePath("/", "layout");
    redirect("/niches?created=1");
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function updateNicheAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin"]);
    const id = str(fd, "niche_id");
    if (!id) return { error: "Nicho nao identificado." };
    const patch = nichePatchSchema.parse(nicheBodyFromForm(fd));
    await updateNiche(id, patch as Record<string, unknown>);
    revalidatePath("/niches");
    revalidatePath("/", "layout");
    redirect("/niches?updated=1");
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function deleteNicheAction(fd: FormData): Promise<void> {
  const id = str(fd, "niche_id");
  if (!id) redirect("/niches");
  const guard = await requireRole(["admin"]).catch(() => null);
  if (!guard) redirect(`/niches?error=${encodeURIComponent("Somente administradores podem excluir nichos.")}`);
  try {
    await deleteNiche(id);
  } catch (err) {
    redirect(`/niches?error=${encodeURIComponent(errorMessage(err))}`);
  }
  revalidatePath("/niches");
  revalidatePath("/", "layout");
  redirect("/niches");
}

/* -------------------------------------------------------------- companies */

function companyBodyFromForm(fd: FormData) {
  return {
    name: str(fd, "name"),
    slug: str(fd, "slug"),
    legal_name: str(fd, "legal_name"),
    domain: str(fd, "domain"),
    status: str(fd, "status"),
    niche_ids: fd.getAll("niche_ids").filter((v): v is string => typeof v === "string"),
  };
}

export async function createCompanyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin"]);
    const input = companyCreateSchema.parse(companyBodyFromForm(fd));
    await createCompany(input);
    revalidatePath("/companies");
    revalidatePath("/", "layout");
    redirect("/companies?created=1");
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function updateCompanyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin"]);
    const id = str(fd, "company_id");
    if (!id) return { error: "Empresa nao identificada." };
    const patch = companyPatchSchema.parse(companyBodyFromForm(fd));
    await updateCompany(id, patch);
    revalidatePath("/companies");
    revalidatePath("/", "layout");
    redirect("/companies?updated=1");
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function deleteCompanyAction(fd: FormData): Promise<void> {
  const id = str(fd, "company_id");
  if (!id) redirect("/companies");
  const guard = await requireRole(["admin"]).catch(() => null);
  if (!guard) redirect(`/companies?error=${encodeURIComponent("Somente administradores podem excluir empresas.")}`);
  try {
    await deleteCompany(id);
  } catch (err) {
    redirect(`/companies?error=${encodeURIComponent(errorMessage(err))}`);
  }
  revalidatePath("/companies");
  revalidatePath("/", "layout");
  redirect("/companies");
}

/* ------------------------------------------------------------ nota / tags */

/** Nota livre na timeline (form simples da pagina do lead). */
export async function addLeadNoteAction(fd: FormData): Promise<void> {
  const id = str(fd, "lead_id");
  const note = str(fd, "note");
  if (!id) redirect("/leads");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirect(`/leads/${id}?error=${encodeURIComponent("Sem permissão para adicionar notas.")}`);
  if (!note) redirect(`/leads/${id}?error=${encodeURIComponent("Escreva a nota antes de salvar.")}`);
  try {
    await addLeadNote(id, note, "ui");
  } catch (err) {
    redirect(`/leads/${id}?error=${encodeURIComponent(errorMessage(err))}`);
  }
  revalidateLeadPaths(id);
  redirect(`/leads/${id}?note=1`);
}

/** Tags + data de follow-up (gravados em metadata). */
export async function updateLeadOrgAction(fd: FormData): Promise<void> {
  const id = str(fd, "lead_id");
  if (!id) redirect("/leads");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirect(`/leads/${id}?error=${encodeURIComponent("Sem permissão para editar o lead.")}`);
  const tags = (str(fd, "tags") ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20);
  const followUp = str(fd, "follow_up_at");
  const followUpAt = followUp && /^\d{4}-\d{2}-\d{2}$/.test(followUp) ? followUp : null;
  try {
    await updateLead(id, { metadata: { tags, follow_up_at: followUpAt } }, "ui");
  } catch (err) {
    redirect(`/leads/${id}?error=${encodeURIComponent(errorMessage(err))}`);
  }
  revalidateLeadPaths(id);
  redirect(`/leads/${id}?updated=1`);
}

/* ------------------------------------------------------------------ import */

interface ImportRow {
  name?: string;
  email?: string;
  cpf?: string;
  phone?: string;
  document?: string;
}

/** Importacao em lote da tela /import (linhas validadas uma a uma via upsert). */
export async function importLeadsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin", "operator"]);
    const companyId = str(fd, "company_id");
    const nicheId = str(fd, "niche_id");
    if (!companyId || !nicheId) return { error: "Selecione empresa e nicho." };

    let rows: ImportRow[];
    try {
      rows = JSON.parse(String(fd.get("rows_json") ?? "[]")) as ImportRow[];
    } catch {
      return { error: "Não foi possível ler as linhas importadas." };
    }
    if (!Array.isArray(rows) || rows.length === 0) return { error: "Nenhuma linha válida para importar." };
    // ponytail: teto simples de 2.000 linhas; suba para job em fila se passar disso
    const capped = rows.slice(0, 2000);

    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const row of capped) {
      try {
        const parsed = leadCreateSchema.parse({
          company_id: companyId,
          niche_id: nicheId,
          name: row.name,
          email: row.email || undefined,
          cpf: row.cpf || undefined,
          phone: row.phone || undefined,
          document: row.document || undefined,
          source: "import:csv",
        });
        const result = await upsertLead(parsed, "import:csv");
        if (result.action === "created") created++;
        else updated++;
      } catch {
        skipped++;
      }
    }
    revalidateLeadPaths();
    redirect(`/leads?imported=${created + updated}&created=${created}&updated=${updated}&skipped=${skipped}`);
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

/* ------------------------------------------------- verificacoes assincronas (wizard) */

export interface DuplicateCheckResult {
  duplicate: boolean;
  leadId?: string;
  matchedBy?: "cpf" | "email" | "document";
  name?: string;
}

/**
 * Verifica (sem gravar) se ja existe lead nesta empresa com mesmo CPF/e-mail/documento.
 * Usado pelo wizard para avisar ANTES de salvar que o upsert atualizara o lead existente.
 * Respeita o escopo: usuario restrito a outra empresa nao recebe informacao.
 */
export async function checkLeadDuplicateAction(input: {
  company_id: string;
  cpf?: string | null;
  email?: string | null;
  document?: string | null;
  excludeLeadId?: string | null;
}): Promise<DuplicateCheckResult> {
  const user = await requireRole(["admin", "operator"]);
  if (!input.company_id || (user.companyId && user.companyId !== input.company_id)) {
    return { duplicate: false };
  }
  const cpf = input.cpf ? input.cpf.replace(/\D/g, "") : null;
  const email = input.email?.trim() ? input.email.trim() : null;
  const document = input.document?.trim() ? input.document.trim() : null;
  if (!cpf && !email && !document) return { duplicate: false };
  const found = await findDuplicate(input.company_id, { cpf, email, document }, input.excludeLeadId ?? undefined);
  if (!found) return { duplicate: false };
  const matchedBy =
    cpf && found.cpf === cpf ? "cpf" : email && found.email?.toLowerCase() === email.toLowerCase() ? "email" : "document";
  return { duplicate: true, leadId: found.id, matchedBy, name: found.name };
}

/** Verifica disponibilidade de slug (empresa/nicho) para o wizard validar em tempo real. */
export async function checkSlugAvailabilityAction(input: {
  kind: "company" | "niche";
  slug: string;
}): Promise<{ available: boolean; slug: string }> {
  await requireRole(["admin"]);
  const slug = slugify(input.slug ?? "");
  if (!slug) return { available: false, slug };
  const table = input.kind === "company" ? companiesTable : nichesTable;
  const rows = await db.select({ id: table.id }).from(table).where(eq(table.slug, slug)).limit(1);
  return { available: rows.length === 0, slug };
}

/** Mantido para revalidacoes simples a partir de componentes cliente. */
export async function getLeadAction(id: string) {
  await requireRole(["admin", "operator", "viewer"]);
  return getLead(id);
}
