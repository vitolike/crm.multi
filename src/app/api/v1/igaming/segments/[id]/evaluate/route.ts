import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { evaluateAndStoreSegment } from "@/lib/igaming/engagement";
import { segmentToApi } from "@/lib/igaming/serializers";

/** POST /api/v1/igaming/segments/:id/evaluate — reavalia e grava membros. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    void actorOfIg;
    const row = await evaluateAndStoreSegment(ctx.companyId, id);
    return ok(segmentToApi(row));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
