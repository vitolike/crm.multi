import { authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { companyToApi, createCompany, listCompanies } from "@/lib/services";
import { companyCreateSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/companies — lista empresas com niche_ids vinculados. */
export async function GET(request: Request) {
  try {
    await authenticate(request);
    const rows = await listCompanies();
    return ok(rows.map(({ company, nicheIds }) => companyToApi(company, nicheIds)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/companies — cria empresa; niche_ids opcional. */
export async function POST(request: Request) {
  try {
    await authenticate(request);
    const input = companyCreateSchema.parse(await readJson(request));
    const { company, nicheIds } = await createCompany(input);
    return ok(companyToApi(company, nicheIds), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
