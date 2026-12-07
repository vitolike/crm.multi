import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { emailDashboard } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/analytics/email */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    return ok(await emailDashboard(companyId));
  } catch (err) { return handleApiError(err); }
}
