import { assertCompanyScope, authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { leadToApi, listLeads, upsertLead } from "@/lib/services";
import { leadCreateSchema, leadListQuerySchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/leads?q=&company_id=&niche_id=&status=&source=&tag=&per_page=
 *     &sort=&order=&created_from=&created_to=&cursor=&cf_<campo>=<valor>
 * Lista/filtra leads (autenticado; chave restrita ve so a propria empresa).
 * Paginacao offset (page/limit) para UI e cursor (next_cursor) para volumes.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    const url = new URL(request.url);
    const params = Object.fromEntries(url.searchParams);
    const query = leadListQuerySchema.parse(params);
    // Filtros por campo dinamico chegam como cf_<key>=<valor>.
    const custom_filters: Record<string, string> = {};
    for (const [k, v] of url.searchParams.entries()) {
      if (k.startsWith("cf_") && v) custom_filters[k.slice(3)] = v;
    }
    const result = await listLeads({
      ...query,
      company_id: scopedCompanyId(auth, query.company_id) ?? query.company_id,
      custom_filters: Object.keys(custom_filters).length ? custom_filters : undefined,
    });
    return okList(result.items.map(leadToApi), {
      page: result.page,
      limit: result.limit,
      total: result.total,
      pages: result.pages,
      next_cursor: result.next_cursor ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/v1/leads (autenticado)
 * Cria OU atualiza (upsert): deduplica por cpf/email/documento na empresa.
 * Resposta 201 (criado) ou 200 (atualizado) com data.action informando.
 * Campos dinamicos vao em `metadata`/`custom_fields` e sao validados pelo schema.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const body = await readJson<Record<string, unknown>>(request);
    // Aceita custom_fields como alias de metadata (metadata tem precedencia).
    const payload = {
      ...body,
      metadata: {
        ...((body.custom_fields as Record<string, unknown> | undefined) ?? {}),
        ...((body.metadata as Record<string, unknown> | undefined) ?? {}),
      },
    };
    const input = leadCreateSchema.parse(payload);
    assertCompanyScope(auth, input.company_id);
    const { lead, action } = await upsertLead(input, auth.via === "db" ? auth.keyName : "api");
    return ok({ ...leadToApi(lead), action }, action === "created" ? 201 : 200);
  } catch (err) {
    return handleApiError(err);
  }
}
