import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { tournamentLeaderboard } from "@/lib/igaming/engagement";
import { getTournamentRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/tournaments/:id/leaderboard?limit=&player_id= — top N + posição do jogador. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getTournamentRow(companyId, id);
    const url = new URL(request.url);
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const playerId = url.searchParams.get("player_id");
    const { rows, total, positionOf } = await tournamentLeaderboard(companyId, id, limit);
    return ok({
      tournament_id: id, total_entries: total, leaderboard: rows,
      ...(playerId ? { player_position: positionOf(playerId) } : {}),
    });
  } catch (err) { return handleApiError(err); }
}
