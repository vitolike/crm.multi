import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayerMissions } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { num } from "@/lib/igaming/core";

/** GET /api/v1/igaming/player-missions?player_id=&status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const playerId = url.searchParams.get("player_id");
    const status = url.searchParams.get("status");
    const rows = await db.select().from(igPlayerMissions)
      .where(and(eq(igPlayerMissions.companyId, companyId),
        ...(playerId ? [eq(igPlayerMissions.playerId, playerId)] : []),
        ...(status ? [eq(igPlayerMissions.status, status as typeof igPlayerMissions.$inferSelect.status)] : [])))
      .orderBy(desc(igPlayerMissions.updatedAt)).limit(200);
    return ok(rows.map((r) => ({
      id: r.id, company_id: r.companyId, mission_id: r.missionId, player_id: r.playerId,
      period_key: r.periodKey, progress: num(r.progress), status: r.status,
      expires_at: r.expiresAt, claimed_at: r.claimedAt, updated_at: r.updatedAt,
    })));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
