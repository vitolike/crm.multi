import { handleApiError, ok } from "@/lib/api-response";
import { auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { getAuditStats } from "@/lib/audit/store";
import { auditStatsQuerySchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/audit/stats?days=7&company_id=
 * Totais, distribuições, atores/módulos principais, anomalias recentes e
 * integridade da hash-chain. Somente `admin`.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const url = new URL(request.url);
    const query = auditStatsQuerySchema.parse(Object.fromEntries(url.searchParams));
    const stats = await getAuditStats({
      days: query.days,
      companyId: query.company_id,
      scopeCompanyId: auditScopeOf(user),
    });
    return ok(stats);
  } catch (err) {
    return handleApiError(err);
  }
}
