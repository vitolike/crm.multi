import { handleApiError, ok, readJson } from "@/lib/api-response";
import {
  applicationToApi,
  getApplication,
  requireAdminApi,
  updateApplication,
} from "@/lib/admin-apps";
import { applicationUpdateSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/admin/apps/:id — detalhe da aplicação. Somente `admin`. */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireAdminApi(request);
    const { id } = await params;
    return ok(applicationToApi(await getApplication(id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * PUT /api/admin/apps/:id — edição completa.
 * Exige `expected_updated_at` (optimistic locking): divergência = 409.
 * Salva aplicação + nova versão + auditoria em uma transação.
 */
export async function PUT(request: Request, { params }: Params) {
  try {
    const actor = await requireAdminApi(request);
    const { id } = await params;
    const input = applicationUpdateSchema.parse(await readJson(request));
    const result = await updateApplication(id, input, actor);
    return ok(
      result.application,
      200,
      result.changed ? "Aplicação atualizada." : "Nenhuma alteração para salvar.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}
