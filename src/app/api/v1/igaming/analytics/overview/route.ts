import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { analyticsOverview } from "@/lib/igaming/service";

/** GET /api/v1/igaming/analytics/overview — DAU/MAU, GGR, bônus, mensagens, IA, jackpots. */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    return ok(await analyticsOverview(companyId));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): agregações com scans limitados (eventos/mensagens).
export const maxDuration = 300;
