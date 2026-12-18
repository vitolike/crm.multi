import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { enrollJourney } from "@/lib/igaming/engagement";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  player_id: z.string().uuid(),
  defer: z.boolean().default(false),
});

/** POST /api/v1/igaming/journeys/:id/enroll {player_id, defer?} — inscreve e processa (salvo defer). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const r = await enrollJourney(ctx.companyId, actorOfIg(ctx), id, input.player_id, { defer: input.defer });
    return ok({
      run_id: r.run.id, journey_id: r.run.journeyId, player_id: r.run.playerId,
      state: r.run.state, variant: r.run.variant, duplicate: r.duplicate,
      current_node_id: r.run.currentNodeId, ...(r.reason ? { reason: r.reason } : {}),
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}
