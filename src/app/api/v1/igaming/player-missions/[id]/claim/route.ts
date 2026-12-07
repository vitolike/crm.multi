import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { claimPlayerMission } from "@/lib/igaming/engagement";
import { num } from "@/lib/igaming/core";

/** POST /api/v1/igaming/player-missions/:id/claim — resgate manual (idempotente). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const r = await claimPlayerMission(ctx.companyId, actorOfIg(ctx), id);
    return ok({
      player_mission_id: r.mission.id, mission_id: r.mission.missionId, player_id: r.mission.playerId,
      status: r.mission.status, duplicate: r.duplicate, progress: num(r.mission.progress),
    });
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
