import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { processJourneyRun } from "@/lib/igaming/engagement";
import type { Ctx } from "@/lib/igaming/domain";

/** POST /api/v1/igaming/journey-runs/:id/process {event_payload?} — avança a run. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const run = await processJourneyRun(ctx.companyId, actorOfIg(ctx), id,
      (body.event_payload as Ctx | undefined) ?? undefined);
    return ok({
      id: run.id, state: run.state, current_node_id: run.currentNodeId,
      variant: run.variant, context: run.context, next_run_at: run.nextRunAt,
      waiting_for_event: run.waitingForEvent,
    });
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
