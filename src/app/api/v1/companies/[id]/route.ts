import { authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import {
  companyToApi,
  deleteCompany,
  getCompany,
  listCompanies,
  updateCompany,
} from "@/lib/services";
import { companyPatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function withNicheIds(idOrSlug: string) {
  const company = await getCompany(idOrSlug);
  const all = await listCompanies();
  const found = all.find((r) => r.company.id === company.id);
  return companyToApi(company, found?.nicheIds ?? []);
}

/** GET /api/v1/companies/:id — aceita UUID ou slug. */
export async function GET(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    return ok(await withNicheIds(id));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/companies/:id — parcial; niche_ids substitui os vinculos. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    const patch = companyPatchSchema.parse(await readJson(request));
    const { company, nicheIds } = await updateCompany(id, patch);
    return ok(companyToApi(company, nicheIds));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/companies/:id — bloqueado se houver leads (409). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    await deleteCompany(id);
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
