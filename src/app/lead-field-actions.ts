"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/current-user";
import { AppError } from "@/lib/errors";
import {
  createLeadField,
  deactivateLeadField,
  deleteLeadField,
  getLeadFieldRow,
  reorderLeadFields,
  updateLeadField,
} from "@/lib/lead-fields";
import { upsertWebhookMapping } from "@/lib/lead-io-service";
import { slugifyFieldKey } from "@/lib/leads-io";
import { formStateFromError, type FormState } from "@/lib/form-state";
import { leadFieldCreateSchema, leadFieldPatchSchema } from "@/lib/validators";

function isRedirectError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "digest" in err &&
      String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT"),
  );
}

function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  const s = typeof v === "string" ? v.trim() : null;
  return s ? s : undefined;
}

function flag(fd: FormData, key: string): boolean {
  const v = fd.get(key);
  return v === "on" || v === "true" || v === "1";
}

function numOrUndefined(fd: FormData, key: string): number | undefined {
  const s = str(fd, key);
  if (!s) return undefined;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

function parseOptionsText(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown[];
      return parsed.map((v) => (typeof v === "string" ? v : String((v as { value?: unknown })?.value ?? ""))).filter(Boolean);
    } catch {
      return [];
    }
  }
  return trimmed.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function validationRulesFromForm(fd: FormData) {
  const rules: Record<string, unknown> = {};
  const min = numOrUndefined(fd, "rule_min");
  const max = numOrUndefined(fd, "rule_max");
  const minLength = numOrUndefined(fd, "rule_min_length");
  const maxLength = numOrUndefined(fd, "rule_max_length");
  if (min !== undefined) rules.min = min;
  if (max !== undefined) rules.max = max;
  if (minLength !== undefined) rules.min_length = Math.floor(minLength);
  if (maxLength !== undefined) rules.max_length = Math.floor(maxLength);
  const regex = str(fd, "rule_regex");
  if (regex) {
    try {
      new RegExp(regex);
    } catch {
      throw new AppError(422, "invalid_regex", "A expressao regular (regex) e invalida.");
    }
    rules.regex = regex;
  }
  const mask = str(fd, "rule_mask");
  if (mask) rules.mask = mask;
  return rules;
}

function fieldBodyFromForm(fd: FormData) {
  const type = str(fd, "type") ?? "text";
  const options = parseOptionsText(str(fd, "options_text"));
  return {
    niche_id: str(fd, "niche_id"),
    company_id: str(fd, "company_id") ?? null,
    key: str(fd, "key"),
    label: str(fd, "label"),
    type,
    required: flag(fd, "required"),
    unique: flag(fd, "unique"),
    show_in_list: flag(fd, "show_in_list"),
    filterable: flag(fd, "filterable"),
    default_value: str(fd, "default_value") ?? null,
    options,
    validation_rules: validationRulesFromForm(fd),
  };
}

function revalidate(nicheId?: string, companyId?: string | null) {
  revalidatePath("/settings/lead-fields");
  revalidatePath("/leads");
  revalidatePath("/leads/novo");
  revalidatePath("/import");
  void nicheId;
  void companyId;
}

/* ------------------------------------------------------------------- CRUD */

export async function createLeadFieldAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireRole(["admin"]);
    const body = fieldBodyFromForm(fd);
    if ((body.type === "select" || body.type === "multiselect") && body.options.length === 0) {
      return { error: "Campos de selecao precisam de opcoes (uma por linha)." };
    }
    const input = leadFieldCreateSchema.parse(body);
    await createLeadField(input, user.email);
    revalidate(input.niche_id, input.company_id);
    const qs = new URLSearchParams({ niche_id: input.niche_id, created: "1" });
    if (input.company_id) qs.set("company_id", input.company_id);
    redirect(`/settings/lead-fields?${qs.toString()}`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function updateLeadFieldAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireRole(["admin"]);
    const id = str(fd, "field_id");
    if (!id) return { error: "Campo nao identificado." };
    const current = await getLeadFieldRow(id);
    const body = fieldBodyFromForm(fd);
    const { niche_id: _n, company_id: _c, ...rest } = body;
    void _n;
    void _c;
    const patch = leadFieldPatchSchema.parse({
      ...rest,
      key: rest.key ?? current.key,
      is_active: str(fd, "is_active") === undefined ? undefined : flag(fd, "is_active"),
    });
    await updateLeadField(id, patch, user.email);
    revalidate(current.nicheId, current.companyId);
    const qs = new URLSearchParams({ niche_id: current.nicheId, updated: "1" });
    if (current.companyId) qs.set("company_id", current.companyId);
    redirect(`/settings/lead-fields?${qs.toString()}`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function deactivateLeadFieldAction(fd: FormData): Promise<void> {
  const id = str(fd, "field_id");
  if (!id) redirect("/settings/lead-fields");
  const guard = await requireRole(["admin"]).catch(() => null);
  if (!guard) redirect(`/settings/lead-fields?error=${encodeURIComponent("Somente administradores podem desativar campos.")}`);
  try {
    const row = await deactivateLeadField(id, guard.email);
    revalidate(row.nicheId, row.companyId);
    const qs = new URLSearchParams({ niche_id: row.nicheId, deactivated: "1" });
    if (row.companyId) qs.set("company_id", row.companyId);
    redirect(`/settings/lead-fields?${qs.toString()}`);
  } catch (err) {
    redirect(`/settings/lead-fields?error=${encodeURIComponent(err instanceof AppError ? err.message : "Erro ao desativar campo.")}`);
  }
}

export async function deleteLeadFieldAction(fd: FormData): Promise<void> {
  const id = str(fd, "field_id");
  if (!id) redirect("/settings/lead-fields");
  const guard = await requireRole(["admin"]).catch(() => null);
  if (!guard) redirect(`/settings/lead-fields?error=${encodeURIComponent("Somente administradores podem excluir campos.")}`);
  try {
    const row = await getLeadFieldRow(id);
    await deleteLeadField(id, guard.email);
    revalidate(row.nicheId, row.companyId);
    const qs = new URLSearchParams({ niche_id: row.nicheId, deleted: "1" });
    if (row.companyId) qs.set("company_id", row.companyId);
    redirect(`/settings/lead-fields?${qs.toString()}`);
  } catch (err) {
    redirect(`/settings/lead-fields?error=${encodeURIComponent(err instanceof AppError ? err.message : "Erro ao excluir campo.")}`);
  }
}

/** Reordenacao (drag & drop / botoes) chamada pelo componente cliente. */
export async function reorderLeadFieldsAction(
  ids: string[],
): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireRole(["admin"]);
    await reorderLeadFields(ids, user.email);
    revalidate();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof AppError ? err.message : "Erro ao reordenar campos." };
  }
}

/**
 * Criacao inline usada pelo mapeamento da importacao ("criar novo campo"):
 * admin/operator, respeitando o escopo de empresa do usuario.
 */
export async function createFieldInlineAction(input: {
  niche_id: string;
  company_id?: string | null;
  label: string;
  type?: string;
}): Promise<{ ok: boolean; key?: string; error?: string }> {
  try {
    const user = await requireRole(["admin", "operator"]);
    if (user.companyId && input.company_id && user.companyId !== input.company_id) {
      return { ok: false, error: "Voce so pode criar campos para a sua empresa." };
    }
    const parsed = leadFieldCreateSchema.parse({
      niche_id: input.niche_id,
      company_id: input.company_id ?? null,
      label: input.label,
      key: slugifyFieldKey(input.label),
      type: input.type ?? "text",
    });
    const row = await createLeadField(parsed, user.email);
    revalidate();
    return { ok: true, key: row.key };
  } catch (err) {
    return {
      ok: false,
      error:
        err && typeof err === "object" && "issues" in err
          ? (err as { issues: { message: string }[] }).issues.map((i) => i.message).join(" ")
          : err instanceof AppError
            ? err.message
            : "Erro ao criar campo.",
    };
  }
}

/* ------------------------------------------------------------------ webhook */

export async function saveWebhookMappingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireRole(["admin"]);
    const provider = str(fd, "provider");
    const companyId = str(fd, "company_id");
    const nicheId = str(fd, "niche_id");
    if (!provider || !companyId || !nicheId) return { error: "Selecione provider, empresa e nicho." };
    let mapping: Record<string, string> = {};
    const raw = str(fd, "mapping_json");
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v !== "string") return { error: `O mapeamento "${k}" precisa ser um caminho de texto (ex.: "user.email").` };
        mapping[k] = v;
      }
    }
    await upsertWebhookMapping({
      provider,
      companyId,
      nicheId,
      secret: str(fd, "secret"),
      mapping,
      actor: user.email,
    });
    revalidatePath("/settings/lead-fields");
    redirect("/settings/lead-fields?webhook=1");
  } catch (err) {
    if (isRedirectError(err)) throw err;
    if (err instanceof SyntaxError) return { error: "O mapeamento JSON e invalido." };
    return formStateFromError(err);
  }
}
