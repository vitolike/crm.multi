import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { campaignAnalytics } from "@/lib/igaming/service";

/** GET /api/v1/igaming/analytics/campaigns — funil de mensagens + runs/variantes por jornada. */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    return ok(await campaignAnalytics(companyId));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): agregações com scans limitados (eventos/mensagens).
export const maxDuration = 300;
