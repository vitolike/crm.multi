import { handleApiError } from "@/lib/api-response";
import { auditBestEffort, contextFromRequest } from "@/lib/audit/context";
import { recordsToCsv } from "@/lib/audit/domain";
import { auditActorOf, auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import {
  appLogToApi,
  auditEventToApi,
  listAppLogsForExport,
  listAuditEventsForExport,
} from "@/lib/audit/store";
import { auditExportQuerySchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOG_EXPORT_COLUMNS = [
  "id",
  "created_at",
  "level",
  "module",
  "message",
  "error",
  "company_id",
  "user_id",
  "request_id",
  "env",
] as const;

function stamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * GET /api/admin/audit/export?kind=events|logs&format=csv|json&...
 * Exporta a trilha/logs (máx. `limit` linhas). A própria exportação é
 * registrada como evento `audit.exported`. Somente `admin`.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    const scope = auditScopeOf(user);
    const url = new URL(request.url);
    const query = auditExportQuerySchema.parse(Object.fromEntries(url.searchParams));

    let body: string;
    let contentType: string;
    let filename: string;
    let rowCount = 0;

    if (query.kind === "logs") {
      const rows = await listAppLogsForExport(
        {
          companyId: query.company_id,
          level: query.level,
          module: query.module,
          from: query.from,
          to: query.to,
          limit: query.limit,
        },
        scope,
      );
      const items = rows.map(appLogToApi);
      rowCount = items.length;
      filename = `app-logs-${stamp()}.${query.format}`;
      if (query.format === "csv") {
        body = recordsToCsv(items as unknown as Record<string, unknown>[], LOG_EXPORT_COLUMNS);
        contentType = "text/csv; charset=utf-8";
      } else {
        body = JSON.stringify(items, null, 2);
        contentType = "application/json; charset=utf-8";
      }
    } else {
      const rows = await listAuditEventsForExport(
        {
          companyId: query.company_id,
          category: query.category,
          action: query.action,
          from: query.from,
          to: query.to,
          limit: query.limit,
        },
        scope,
      );
      const items = rows.map(auditEventToApi);
      rowCount = items.length;
      filename = `audit-events-${stamp()}.${query.format}`;
      if (query.format === "csv") {
        body = recordsToCsv(items as unknown as Record<string, unknown>[]);
        contentType = "text/csv; charset=utf-8";
      } else {
        body = JSON.stringify(items, null, 2);
        contentType = "application/json; charset=utf-8";
      }
    }

    await auditBestEffort({
      action: "audit.exported",
      actor: auditActorOf(user),
      companyId: scope ?? query.company_id ?? null,
      entityType: "audit",
      summary: `Exportação de ${query.kind === "logs" ? "logs" : "auditoria"} (${query.format.toUpperCase()}, ${rowCount} linha(s)).`,
      detail: {
        kind: query.kind,
        format: query.format,
        rows: rowCount,
        category: query.category ?? null,
        action_filter: query.action ?? null,
        level: query.level ?? null,
        module: query.module ?? null,
        from: query.from?.toISOString() ?? null,
        to: query.to?.toISOString() ?? null,
      },
      source: "api",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...(ctx.requestId ? { "x-request-id": ctx.requestId } : {}),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
