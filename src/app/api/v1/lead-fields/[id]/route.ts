import { assertCompanyScope, authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { forbidden } from "@/lib/errors";
import {
  deactivateLeadField,
  deleteLeadField,
  getLeadFieldRow,
  rowToFieldDef,
  updateLeadField,
} from "@/lib/lead-fields";
import { leadFieldPatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadScoped(id: string, companyId: string | null) {
  const row = await getLeadFieldRow(id);
  if (companyId) {
    if (!row.companyId) throw forbidden("Esta API Key nao pode alterar campo global (sem empresa).");
    assertCompanyScope({ companyId, keyName: "", via: "db" }, row.companyId);
  }
  return row;
}

/** PATCH /api/v1/lead-fields/:id — edita (mudanca de tipo gera auditoria type_changed). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    await loadScoped(id, auth.companyId);
    const patch = leadFieldPatchSchema.parse(await readJson(request));
    const row = await updateLeadField(id, patch, `api:${auth.keyName}`);
    return ok({ id: row.id, niche_id: row.nicheId, company_id: row.companyId, ...rowToFieldDef(row) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/lead-fields/:id?deactivate=1 — exclui so sem dados; deactivate=1 desativa. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    await loadScoped(id, auth.companyId);
    const url = new URL(request.url);
    if (url.searchParams.get("deactivate") === "1") {
      const row = await deactivateLeadField(id, `api:${auth.keyName}`);
      return ok({ id: row.id, deactivated: true });
    }
    await deleteLeadField(id, `api:${auth.keyName}`);
    return ok({ id, deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
