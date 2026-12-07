import { handleApiError, ok, readJson } from "@/lib/api-response";
import { requireAdminApi, updateApplicationStatus } from "@/lib/admin-apps";
import { applicationStatusSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/admin/apps/:id/status — ativa/desativa (ou rascunho).
 * Aceita `expected_updated_at` opcional para optimistic locking.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const actor = await requireAdminApi(request);
    const { id } = await params;
    const input = applicationStatusSchema.parse(await readJson(request));
    const result = await updateApplicationStatus(id, input, actor);
    return ok(
      result.application,
      200,
      result.changed ? "Status atualizado." : "O status já era este.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}
