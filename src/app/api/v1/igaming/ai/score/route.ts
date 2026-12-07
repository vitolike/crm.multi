import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { scorePlayer } from "@/lib/igaming/ai";
import { findPlayerByExternal, getPlayer } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { aiScoreSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/ai/score {player_id|external_player_id, model_key?} — scoring online explicável. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = aiScoreSchema.parse(body);
    const player = input.player_id
      ? await getPlayer(ctx.companyId, input.player_id)
      : input.external_player_id ? await findPlayerByExternal(ctx.companyId, input.external_player_id) : null;
    if (!player) throw notFound("Jogador");
    const scores = await scorePlayer(ctx.companyId, actorOfIg(ctx), player, input.model_key);
    return ok({ player_id: player.id, scores });
  } catch (err) { return handleApiError(err); }
}
