import { handleApiError, ok } from "@/lib/api-response";
import { getChatAnalytics } from "@/lib/chat/analytics";
import { chatContext } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/analytics — KPIs e séries do módulo de chat. */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    return ok(await getChatAnalytics(companyId));
  } catch (err) {
    return handleApiError(err);
  }
}
