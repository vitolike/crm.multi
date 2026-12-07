import { handleApiError, ok } from "@/lib/api-response";
import { contextFromRequest } from "@/lib/audit/context";
import { auditActorOf, auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { purgeExpired } from "@/lib/audit/store";
import { auditPurgeSchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/audit/purge — expurgo por retenção (settings ou
 * `older_than_days`). O expurgo em si é registrado como `audit.purged`.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    let body: unknown = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const input = auditPurgeSchema.parse(body ?? {});
    const scope = auditScopeOf(user);
    const result = await purgeExpired({
      ...input,
      company_id: scope ?? input.company_id ?? null,
      actor: auditActorOf(user),
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
    const res = ok(
      {
        deleted_audit_events: result.deletedAuditEvents,
        deleted_app_logs: result.deletedAppLogs,
        cutoff_audit: result.cutoffAudit,
        cutoff_logs: result.cutoffLogs,
        event_id: result.eventId,
      },
      200,
      "Expurgo concluído.",
    );
    if (ctx.requestId) res.headers.set("x-request-id", ctx.requestId);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
