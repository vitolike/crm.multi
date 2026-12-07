import { handleApiError, ok } from "@/lib/api-response";
import { auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { auditEventToApi, getAuditEvent } from "@/lib/audit/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/audit/events/:id — detalhe (before/after/diff/hash) de um evento. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuditAdminApi(request);
    const { id } = await params;
    const row = await getAuditEvent(id, auditScopeOf(user));
    return ok(auditEventToApi(row));
  } catch (err) {
    return handleApiError(err);
  }
}
