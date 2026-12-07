import { handleApiError, ok, readJson } from "@/lib/api-response";
import { requireAdminApi, rollbackApplication } from "@/lib/admin-apps";
import { applicationRollbackSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/apps/:id/rollback { version_id | version_number }
 * Restaura o snapshot-alvo como uma NOVA versão (histórico preservado).
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const actor = await requireAdminApi(request);
    const { id } = await params;
    const input = applicationRollbackSchema.parse(await readJson(request));
    const result = await rollbackApplication(id, input, actor);
    return ok(
      result.application,
      200,
      `Rollback concluído: nova versão #${result.version?.version_number} criada a partir da #${result.rolled_back_from.version_number}.`,
    );
  } catch (err) {
    return handleApiError(err);
  }
}
