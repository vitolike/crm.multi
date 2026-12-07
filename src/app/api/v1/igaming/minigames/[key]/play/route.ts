import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, idempotencyKeyOf, igContext } from "@/lib/igaming/http";
import { playMinigame } from "@/lib/igaming/engagement";
import { num } from "@/lib/igaming/core";
import { minigamePlaySchema } from "@/lib/igaming/validators";

/** POST /api/v1/igaming/minigames/:key/play {player_id,idempotency_key?} — giro com seed auditável. */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { key } = await params;
    const input = minigamePlaySchema.parse({ ...body, idempotency_key: body.idempotency_key ?? idempotencyKeyOf(request) ?? undefined });
    const r = await playMinigame(ctx.companyId, actorOfIg(ctx), key, {
      playerId: input.player_id, idempotencyKey: input.idempotency_key,
    });
    return ok({
      play_id: r.play.id, game_key: key, prize_key: r.play.prizeKey,
      prize: r.prize, points_awarded: num(r.play.pointsAwarded),
      bonus_id: r.play.bonusId, seed: r.play.seed, duplicate: r.duplicate,
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
