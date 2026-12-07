import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { articleToApi, getTicket, suggestedArticles } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/tickets/:id/suggested-articles?limit=5 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { id } = await params;
    const limit = Math.min(20, Math.max(1, Number(new URL(request.url).searchParams.get("limit") ?? "5") || 5));
    const ticket = await getTicket(companyId, id);
    const hits = await suggestedArticles(companyId, ticket, limit);
    return ok(hits.map((h) => ({ article: articleToApi(h.article), score: Math.round(h.score * 10000) / 10000 })));
  } catch (err) {
    return handleApiError(err);
  }
}
