import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { createApplication, listApplications, requireAdminApi } from "@/lib/admin-apps";
import { applicationCreateSchema, applicationListQuerySchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/apps?q=&status=&page=&limit=
 * Lista paginada de aplicações editáveis. Somente `admin` (sessão do painel).
 */
export async function GET(request: Request) {
  try {
    await requireAdminApi(request);
    const url = new URL(request.url);
    const query = applicationListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const { items, pagination } = await listApplications(query);
    return okList(items, pagination);
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/admin/apps — cadastra uma nova aplicação.
 * Nasce com versão 1 + auditoria `created` na mesma transação; nome
 * duplicado responde 409. Somente `admin`.
 */
export async function POST(request: Request) {
  try {
    const actor = await requireAdminApi(request);
    const input = applicationCreateSchema.parse(await readJson(request));
    const result = await createApplication(input, actor);
    return ok(result.application, 201, "Aplicação criada.");
  } catch (err) {
    return handleApiError(err);
  }
}
