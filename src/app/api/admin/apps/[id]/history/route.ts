import { handleApiError, ok } from "@/lib/api-response";
import { getApplicationHistory, requireAdminApi } from "@/lib/admin-apps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/admin/apps/:id/history
 * Versões (snapshot + diff contra a anterior) e auditoria campo a campo.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireAdminApi(request);
    const { id } = await params;
    return ok(await getApplicationHistory(id));
  } catch (err) {
    return handleApiError(err);
  }
}
