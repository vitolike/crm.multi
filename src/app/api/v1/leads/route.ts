import { assertCompanyScope, authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { leadToApi, listLeads, upsertLead } from "@/lib/services";
import { leadCreateSchema, leadListQuerySchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/leads?q=&company_id=&niche_id=&status=&source=&page=&limit=
 * Lista/filtra leads (autenticado; chave restrita ve so a propria empresa).
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    const url = new URL(request.url);
    const query = leadListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const result = await listLeads({
      ...query,
      company_id: scopedCompanyId(auth, query.company_id) ?? query.company_id,
    });
    return okList(result.items.map(leadToApi), {
      page: result.page,
      limit: result.limit,
      total: result.total,
      pages: result.pages,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/v1/leads (autenticado)
 * Cria OU atualiza (upsert): deduplica por cpf/email/documento na empresa.
 * Resposta 201 (criado) ou 200 (atualizado) com data.action informando.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const input = leadCreateSchema.parse(await readJson(request));
    assertCompanyScope(auth, input.company_id);
    const { lead, action } = await upsertLead(input, auth.via === "db" ? auth.keyName : "api");
    return ok({ ...leadToApi(lead), action }, action === "created" ? 201 : 200);
  } catch (err) {
    return handleApiError(err);
  }
}
