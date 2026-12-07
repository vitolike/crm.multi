import { handleApiError, okList } from "@/lib/api-response";
import { contextFromRequest } from "@/lib/audit/context";
import { auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { listAppLogs } from "@/lib/audit/store";
import { appLogListQuerySchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/audit/logs?level=&module=&q=&from=&to=&page=&limit=
 * Logs estruturados da aplicação (`crm_multi.app_logs`). Somente `admin`.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    const url = new URL(request.url);
    const query = appLogListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const { items, pagination } = await listAppLogs(query, auditScopeOf(user));
    const res = okList(items, pagination);
    if (ctx.requestId) res.headers.set("x-request-id", ctx.requestId);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
