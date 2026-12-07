import { assertCompanyScope, authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { deleteLead, getLeadDetail, leadToApi, updateLead } from "@/lib/services";
import { leadPatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/leads/:id — detalhe + empresa/nicho resumidos. */
export async function GET(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const { lead, company, niche } = await getLeadDetail(id);
    assertCompanyScope(auth, lead.companyId);
    return ok({
      ...leadToApi(lead),
      company: company ? { id: company.id, slug: company.slug, name: company.name } : null,
      niche: niche
        ? { id: niche.id, slug: niche.slug, name: niche.name, stages: niche.stages, custom_fields: niche.customFields }
        : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/leads/:id — atualizacao parcial (valida etapa e deduplicacao). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const patch = leadPatchSchema.parse(await readJson(request));
    assertCompanyScope(auth, patch.company_id);
    const lead = await updateLead(id, patch, "api");
    assertCompanyScope(auth, lead.companyId);
    return ok(leadToApi(lead));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/leads/:id */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const { lead } = await getLeadDetail(id);
    assertCompanyScope(auth, lead.companyId);
    await deleteLead(id);
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
