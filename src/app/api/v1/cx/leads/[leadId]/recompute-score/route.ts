import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { recomputeLeadScore } from "@/lib/cx/service";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  events: z.array(z.object({ type: z.string().max(100) })).max(1000).default([]),
});

/** POST /api/v1/cx/leads/:leadId/recompute-score {events:[{type}]} — ≥50 emite lead.mql. */
export async function POST(request: Request, { params }: { params: Promise<{ leadId: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { leadId } = await params;
    const input = schema.parse(body);
    const result = await recomputeLeadScore(ctx.companyId, actorOf(ctx), leadId, input.events);
    return ok(result);
  } catch (err) { return handleApiError(err); }
}
