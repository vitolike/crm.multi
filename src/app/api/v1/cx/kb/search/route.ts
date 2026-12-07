import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { articleToApi, searchArticles } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/kb/search?q=&limit= — busca híbrida (vetor + BM25). */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? "";
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? "10") || 10));
    if (!q.trim()) return ok([]);
    const hits = await searchArticles(companyId, q, limit);
    return ok(hits.map((h) => ({ article: articleToApi(h.article), score: Math.round(h.score * 10000) / 10000 })));
  } catch (err) {
    return handleApiError(err);
  }
}
