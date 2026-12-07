import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { contextFromRequest } from "@/lib/audit/context";
import { auditActorOf, auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { auditEventToApi, listAuditEvents, recordAudit } from "@/lib/audit/store";
import { auditEventCreateSchema, auditEventListQuerySchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/audit/events?company_id=&actor_id=&action=&category=&q=&from=&to=&page=&limit=
 * Trilha de auditoria paginada (mais recente primeiro). Somente `admin`;
 * usuário restrito a uma empresa só lê os eventos dela.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    const url = new URL(request.url);
    const query = auditEventListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const { items, pagination } = await listAuditEvents(query, auditScopeOf(user));
    const res = okList(items, pagination);
    if (ctx.requestId) res.headers.set("x-request-id", ctx.requestId);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/admin/audit/events — ingestão programática de um evento
 * (integrações internas). Segredos são redigidos e o evento entra na
 * hash-chain. Somente `admin`.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    const input = auditEventCreateSchema.parse(await readJson(request));
    const scope = auditScopeOf(user);
    const row = await recordAudit({
      action: input.action,
      category: input.category,
      companyId: scope ?? input.company_id ?? null,
      actor: input.actor_type
        ? { type: input.actor_type, id: input.actor_id ?? null, label: input.actor_label ?? null }
        : auditActorOf(user),
      entityType: input.entity_type,
      entityId: input.entity_id,
      summary: input.summary,
      before: input.before ?? null,
      after: input.after ?? null,
      detail: input.detail ?? {},
      source: "api",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
    const res = ok(row ? auditEventToApi(row) : { recorded: false }, 201, "Evento de auditoria registrado.");
    if (ctx.requestId) res.headers.set("x-request-id", ctx.requestId);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
