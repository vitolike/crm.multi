import { z } from "zod";
import { handleApiError, ok } from "@/lib/api-response";
import { auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { shortHash } from "@/lib/audit/domain";
import { verifyHashChain } from "@/lib/audit/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const verifyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5000).default(500),
  company_id: z
    .preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().uuid().optional()),
});

/**
 * GET /api/admin/audit/verify?limit=500&company_id=
 * Recalcula a hash-chain (janela mais recente) e reporta integridade.
 * Lacunas de `prev_hash` por expurgo são informadas em `gaps`, sem reprovar.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const url = new URL(request.url);
    const query = verifyQuerySchema.parse(Object.fromEntries(url.searchParams));
    const result = await verifyHashChain({
      limit: query.limit,
      companyId: query.company_id,
      scopeCompanyId: auditScopeOf(user),
    });
    return ok({
      ok: result.ok,
      checked: result.checked,
      gaps: result.gaps,
      broken_at_id: result.brokenAtId,
      broken_reason: result.brokenReason,
      head_id: result.headId,
      head_hash: result.headHash,
      head_hash_short: shortHash(result.headHash),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
