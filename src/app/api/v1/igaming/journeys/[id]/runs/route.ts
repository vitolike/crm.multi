import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneyRuns } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getJourneyRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/journeys/:id/runs?status=&from=&to= */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getJourneyRow(companyId, id);
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const rows = await db.select().from(igJourneyRuns)
      .where(and(eq(igJourneyRuns.companyId, companyId), eq(igJourneyRuns.journeyId, id),
        ...(status ? [eq(igJourneyRuns.state, status as typeof igJourneyRuns.$inferSelect.state)] : [])))
      .orderBy(desc(igJourneyRuns.createdAt)).limit(200);
    return ok(rows.map((r) => ({
      id: r.id, journey_id: r.journeyId, player_id: r.playerId, state: r.state,
      current_node_id: r.currentNodeId, variant: r.variant, context: r.context,
      started_at: r.startedAt, ended_at: r.endedAt, next_run_at: r.nextRunAt,
      waiting_for_event: r.waitingForEvent,
    })));
  } catch (err) { return handleApiError(err); }
}
