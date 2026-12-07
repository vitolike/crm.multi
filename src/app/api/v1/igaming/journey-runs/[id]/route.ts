import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneyEventLog, igJourneyRuns } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/journey-runs/:id — run + log de eventos. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const [run] = await db.select().from(igJourneyRuns)
      .where(and(eq(igJourneyRuns.id, id), eq(igJourneyRuns.companyId, companyId))).limit(1);
    if (!run) throw notFound("Execução de jornada");
    const log = await db.select().from(igJourneyEventLog)
      .where(eq(igJourneyEventLog.runId, id)).orderBy(asc(igJourneyEventLog.createdAt));
    return ok({ ...run, company_id: run.companyId, journey_id: run.journeyId, player_id: run.playerId, log });
  } catch (err) { return handleApiError(err); }
}
