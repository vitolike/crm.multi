/**
 * Campos dinamicos do lead (schema em `lead_fields`, migration 0006).
 * A definicao efetiva de um nicho/empresa mescla, nesta ordem:
 *   1) legado niches.custom_fields (compatibilidade installs antigos)
 *   2) lead_fields do nicho (company_id NULL)
 *   3) lead_fields especificos da empresa (company_id = empresa) — sobrescreve por key
 * Valores continuam gravados em leads.metadata (exposto como custom_fields).
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  leadFieldAudit,
  leadFields,
  leads,
  niches,
  type CustomField,
  type LeadFieldRow,
} from "@/db/schema";
import { coerceCustomValues, extractCustomFields, slugifyFieldKey, validateCustomFieldValue } from "./leads-io";
import { conflict, notFound, unprocessable } from "./errors";
import type { LeadFieldCreateInput, LeadFieldPatchInput } from "./validators";

/** Campos nativos do lead: nunca sao campos dinamicos (chaves reservadas). */
export const RESERVED_FIELD_KEYS = new Set([
  "name",
  "email",
  "phone",
  "cpf",
  "document",
  "status",
  "source",
  "score",
  "assigned_to",
  "notes",
  "id",
  "company_id",
  "niche_id",
  "metadata",
  "tags",
  "follow_up_at",
]);

export function rowToFieldDef(row: LeadFieldRow): CustomField {
  return {
    key: row.key,
    label: row.label,
    type: row.type,
    options: row.options ?? [],
    required: row.required,
    unique: row.unique,
    default_value: row.defaultValue,
    validation_rules: row.validationRules ?? {},
    order: row.order,
    is_active: row.isActive,
    is_system: row.isSystem,
    show_in_list: row.showInList,
    filterable: row.filterable,
  };
}

function normalizeLegacyType(type: string): CustomField["type"] {
  return (type === "boolean" ? "checkbox" : type) as CustomField["type"];
}

async function getNicheRow(nicheId: string) {
  const rows = await db.select().from(niches).where(eq(niches.id, nicheId)).limit(1);
  if (!rows[0]) throw notFound("Nicho");
  return rows[0];
}

export async function listLeadFieldRows(params: {
  niche_id: string;
  company_id?: string | null;
  includeInactive?: boolean;
}): Promise<LeadFieldRow[]> {
  const conditions = [eq(leadFields.nicheId, params.niche_id)];
  if (params.company_id !== undefined) {
    conditions.push(
      params.company_id === null
        ? sql`${leadFields.companyId} IS NULL`
        : eq(leadFields.companyId, params.company_id),
    );
  }
  if (!params.includeInactive) conditions.push(eq(leadFields.isActive, true));
  return db
    .select()
    .from(leadFields)
    .where(and(...conditions))
    .orderBy(asc(leadFields.order), asc(leadFields.createdAt));
}

/**
 * Definicoes efetivas (ordenadas) para um nicho (+ empresa opcional).
 * `includeInactive`: inclui desativados no fim (para exportacao "incluir inativos").
 */
export async function listEffectiveLeadFields(
  nicheId: string,
  companyId?: string | null,
  opts: { includeInactive?: boolean } = {},
): Promise<CustomField[]> {
  const niche = await getNicheRow(nicheId).catch(() => null);
  const byKey = new Map<string, CustomField>();

  // 1) legado
  const legacy: CustomField[] = (niche?.customFields ?? []).map((f, i) => ({
    ...f,
    type: normalizeLegacyType(f.type),
    order: f.order ?? i,
    is_active: f.is_active ?? true,
  }));
  for (const def of legacy) {
    if (!RESERVED_FIELD_KEYS.has(def.key) && def.is_active !== false) byKey.set(def.key, def);
  }

  // 2) lead_fields: globais do nicho, depois especificos da empresa
  const scopes: (string | null)[] = companyId ? [null, companyId] : [null];
  for (const scope of scopes) {
    const rows = await listLeadFieldRows({
      niche_id: nicheId,
      company_id: scope,
      includeInactive: opts.includeInactive ?? false,
    });
    for (const row of rows) {
      if (row.isSystem) continue; // campo nativo: nao entra como customizado
      const def = rowToFieldDef(row);
      // Empresa-especifico sobrescreve o global/legado na mesma posicao.
      byKey.set(def.key, { ...(byKey.get(def.key) ?? {}), ...def });
    }
  }

  const defs = [...byKey.values()];
  defs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return defs;
}

export interface ScopedFieldDefs {
  companyId: string | null;
  nicheId: string;
  fields: CustomField[];
}

/** Definições efetivas para todas as combinações nicho × (global + empresas) — usado pelos forms. */
export async function listAllEffectiveLeadFields(
  nicheIds: string[],
  companyIds: string[],
): Promise<ScopedFieldDefs[]> {
  const out: ScopedFieldDefs[] = [];
  for (const nicheId of nicheIds) {
    out.push({ companyId: null, nicheId, fields: await listEffectiveLeadFields(nicheId, null) });
    for (const companyId of companyIds) {
      out.push({ companyId, nicheId, fields: await listEffectiveLeadFields(nicheId, companyId) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------- audit */

async function auditField(
  action: "created" | "updated" | "deactivated" | "deleted" | "reordered" | "type_changed",
  row: LeadFieldRow,
  actor: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
) {
  await db.insert(leadFieldAudit).values({
    leadFieldId: row.id,
    nicheId: row.nicheId,
    companyId: row.companyId,
    action,
    actor,
    before,
    after,
  });
}

function snapshot(row: LeadFieldRow): Record<string, unknown> {
  return { ...rowToFieldDef(row), niche_id: row.nicheId, company_id: row.companyId };
}

async function getFieldRow(id: string): Promise<LeadFieldRow> {
  const rows = await db.select().from(leadFields).where(eq(leadFields.id, id)).limit(1);
  if (!rows[0]) throw notFound("Campo do lead");
  return rows[0];
}

async function assertScopeKeyFree(
  nicheId: string,
  companyId: string | null,
  key: string,
  excludeId?: string,
) {
  const rows = await db
    .select({ id: leadFields.id })
    .from(leadFields)
    .where(
      and(
        eq(leadFields.nicheId, nicheId),
        companyId === null ? sql`${leadFields.companyId} IS NULL` : eq(leadFields.companyId, companyId),
        eq(leadFields.key, key),
      ),
    );
  if (rows[0] && rows[0].id !== excludeId) {
    throw conflict(`Ja existe um campo "${key}" neste nicho/empresa.`);
  }
}

/** Ha algum lead (no escopo do campo) com valor gravado nesta chave? */
export async function fieldHasData(row: LeadFieldRow): Promise<boolean> {
  const conditions = [eq(leads.nicheId, row.nicheId), sql`${leads.metadata} ? ${row.key}`];
  if (row.companyId) conditions.push(eq(leads.companyId, row.companyId));
  const rows = await db.select({ id: leads.id }).from(leads).where(and(...conditions)).limit(1);
  return rows.length > 0;
}

/* --------------------------------------------------------------------- CRUD */

export async function createLeadField(
  input: LeadFieldCreateInput,
  actor = "admin",
): Promise<LeadFieldRow> {
  await getNicheRow(input.niche_id);
  const companyId = input.company_id ?? null;
  const key = (input.key ?? "").trim() || slugifyFieldKey(input.label);
  if (RESERVED_FIELD_KEYS.has(key)) {
    throw unprocessable(`A chave "${key}" e reservada (campo nativo do lead).`);
  }
  await assertScopeKeyFree(input.niche_id, companyId, key);

  let order = input.order;
  if (order === undefined) {
    const siblings = await listLeadFieldRows({
      niche_id: input.niche_id,
      company_id: companyId,
      includeInactive: true,
    });
    order = siblings.reduce((m, r) => Math.max(m, r.order), -1) + 1;
  }

  const type = (input.type === "boolean" ? "checkbox" : input.type) as LeadFieldRow["type"];
  const [row] = await db
    .insert(leadFields)
    .values({
      nicheId: input.niche_id,
      companyId,
      key,
      label: input.label,
      type,
      required: input.required ?? false,
      unique: input.unique ?? false,
      defaultValue: input.default_value ?? null,
      options: input.options ?? [],
      validationRules: input.validation_rules ?? {},
      order,
      isActive: true,
      isSystem: false,
      showInList: input.show_in_list ?? false,
      filterable: input.filterable ?? false,
    })
    .returning();
  await auditField("created", row, actor, null, snapshot(row));
  return row;
}

export async function updateLeadField(
  id: string,
  patch: LeadFieldPatchInput,
  actor = "admin",
): Promise<LeadFieldRow> {
  const current = await getFieldRow(id);
  if (current.isSystem) throw conflict("Campo nativo do sistema nao pode ser editado.");

  const changes: Partial<typeof leadFields.$inferInsert> = {};
  if (patch.label !== undefined) changes.label = patch.label;
  if (patch.key !== undefined && patch.key.trim() !== "" && patch.key !== current.key) {
    const key = patch.key.trim();
    if (RESERVED_FIELD_KEYS.has(key)) throw unprocessable(`A chave "${key}" e reservada (campo nativo do lead).`);
    await assertScopeKeyFree(current.nicheId, current.companyId, key, current.id);
    changes.key = key;
  }
  const typeChanged = patch.type !== undefined && (patch.type === "boolean" ? "checkbox" : patch.type) !== current.type;
  if (patch.type !== undefined) changes.type = (patch.type === "boolean" ? "checkbox" : patch.type) as LeadFieldRow["type"];
  if (patch.required !== undefined) changes.required = patch.required;
  if (patch.unique !== undefined) changes.unique = patch.unique;
  if (patch.default_value !== undefined) changes.defaultValue = patch.default_value;
  if (patch.options !== undefined) changes.options = patch.options;
  if (patch.validation_rules !== undefined) changes.validationRules = patch.validation_rules;
  if (patch.order !== undefined) changes.order = patch.order;
  if (patch.show_in_list !== undefined) changes.showInList = patch.show_in_list;
  if (patch.filterable !== undefined) changes.filterable = patch.filterable;
  if (patch.is_active !== undefined) changes.isActive = patch.is_active;

  const [row] = await db.update(leadFields).set(changes).where(eq(leadFields.id, id)).returning();
  await auditField(typeChanged ? "type_changed" : "updated", row, actor, snapshot(current), snapshot(row));
  if (patch.is_active === false && current.isActive) {
    await auditField("deactivated", row, actor, snapshot(current), snapshot(row));
  }
  return row;
}

export async function deactivateLeadField(id: string, actor = "admin"): Promise<LeadFieldRow> {
  const current = await getFieldRow(id);
  if (current.isSystem) throw conflict("Campo nativo do sistema nao pode ser desativado.");
  const [row] = await db
    .update(leadFields)
    .set({ isActive: false })
    .where(eq(leadFields.id, id))
    .returning();
  await auditField("deactivated", row, actor, snapshot(current), snapshot(row));
  return row;
}

export async function deleteLeadField(id: string, actor = "admin"): Promise<void> {
  const current = await getFieldRow(id);
  if (current.isSystem) throw conflict("Campo nativo do sistema nao pode ser excluido.");
  if (await fieldHasData(current)) {
    throw conflict(
      `O campo "${current.label}" ja possui dados nos leads e nao pode ser excluido. Desative-o (os dados ficam preservados).`,
    );
  }
  await db.delete(leadFields).where(eq(leadFields.id, id));
  await auditField("deleted", current, actor, snapshot(current), null);
}

/** Reordena (ids na nova ordem). Todos devem existir. */
export async function reorderLeadFields(ids: string[], actor = "admin"): Promise<void> {
  if (!ids.length) return;
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      const [row] = await tx
        .select()
        .from(leadFields)
        .where(eq(leadFields.id, ids[i]))
        .limit(1);
      if (!row) throw notFound("Campo do lead");
      await tx.update(leadFields).set({ order: i }).where(eq(leadFields.id, row.id));
      await tx.insert(leadFieldAudit).values({
        leadFieldId: row.id,
        nicheId: row.nicheId,
        companyId: row.companyId,
        action: "reordered",
        actor,
        before: { order: row.order },
        after: { order: i },
      });
    }
  });
}

export async function listLeadFieldAudit(nicheId: string, limit = 50) {
  return db
    .select()
    .from(leadFieldAudit)
    .where(eq(leadFieldAudit.nicheId, nicheId))
    .orderBy(desc(leadFieldAudit.createdAt))
    .limit(limit);
}

/* ---------------------------------------------------------------- validacao */

/**
 * Valida (e coerce) valores de custom_fields contra o schema efetivo.
 * - mode "create": campos required sao exigidos.
 * - mode "update": valida apenas as chaves presentes em `values`.
 * Lanca unprocessable (422) com details.fields = {key: mensagem}.
 * Retorna os valores coeridos (somente chaves conhecidas) para persistir.
 */
export async function assertCustomValues(params: {
  nicheId: string;
  companyId: string;
  values: Record<string, unknown>;
  mode: "create" | "update";
  excludeLeadId?: string;
}): Promise<Record<string, unknown>> {
  const defs = await listEffectiveLeadFields(params.nicheId, params.companyId);
  if (defs.length === 0) return {};

  const coerced: Record<string, unknown> = {};
  const errors: Record<string, string> = {};

  if (params.mode === "create") {
    // Aplica default_value onde o valor nao veio.
    const filled: Record<string, unknown> = { ...params.values };
    for (const def of defs) {
      const cur = filled[def.key];
      const empty = cur === undefined || cur === null || (typeof cur === "string" && cur.trim() === "");
      if (empty && def.default_value) filled[def.key] = def.default_value;
    }
    const r = coerceCustomValues(defs, filled, { requireAll: true });
    Object.assign(errors, r.errors);
    Object.assign(coerced, r.values);
  } else {
    for (const def of defs) {
      if (!(def.key in params.values)) continue;
      const r = validateCustomFieldValue(def, params.values[def.key]);
      if (!r.ok) errors[def.key] = r.error;
      else if (r.value !== undefined) coerced[def.key] = r.value;
    }
  }
  if (Object.keys(errors).length > 0) {
    const first = Object.values(errors)[0];
    throw unprocessable(first, { fields: errors });
  }

  // Unicidade por campo (dentro da empresa).
  for (const def of defs) {
    if (!def.unique || !(def.key in coerced)) continue;
    const value = coerced[def.key];
    const wanted = Array.isArray(value) ? value.map(String) : [String(value)];
    // Checagem direta por valor (string ou membro de array multiselect).
    const wantedList = sql.join(
      wanted.map((v) => sql`${v}`),
      sql`, `,
    );
    const found = await db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.companyId, params.companyId),
          sql`(
            ${leads.metadata}->>${def.key} IN (${wantedList})
            OR EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(
                CASE jsonb_typeof(${leads.metadata}->${def.key})
                  WHEN 'array' THEN ${leads.metadata}->${def.key}
                  ELSE '[]'::jsonb END
              ) AS el(v) WHERE el.v IN (${wantedList})
            )
          )`,
          params.excludeLeadId ? sql`${leads.id} <> ${params.excludeLeadId}` : undefined,
        ),
      )
      .limit(1);
    if (found[0]) {
      throw conflict(`Ja existe outro lead nesta empresa com o mesmo "${def.label}".`, {
        field: def.key,
        duplicate_lead_id: found[0].id,
      });
    }
  }

  return coerced;
}

/** custom_fields de um lead (metadata sem chaves de sistema) — reexportado p/ services. */
export { extractCustomFields };
export { getFieldRow as getLeadFieldRow };
