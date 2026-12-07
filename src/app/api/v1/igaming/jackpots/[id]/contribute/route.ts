import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { contributeJackpot, findPlayerByExternal, getPlayer, num } from "@/lib/igaming/core";
import { jackpotContributeSchema } from "@/lib/igaming/validators";
import { getJackpotRow } from "@/lib/igaming/serializers";

/** POST /api/v1/igaming/jackpots/:id/contribute {bet_id,stake_amount,...} — idempotente por bet. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getJackpotRow(ctx.companyId, id);
    const input = jackpotContributeSchema.parse(body);
    let playerId: string | null = input.player_id ?? null;
    if (!playerId && input.external_player_id) {
      const p = await findPlayerByExternal(ctx.companyId, input.external_player_id);
      playerId = p?.id ?? null;
    }
    if (playerId) await getPlayer(ctx.companyId, playerId);
    const r = await contributeJackpot(ctx.companyId, actorOfIg(ctx), id, {
      betId: input.bet_id, playerId, stakeAmount: input.stake_amount, source: input.source,
    });
    return ok({
      contribution_id: r.contribution.id, jackpot_id: id, bet_id: input.bet_id,
      amount: num(r.contribution.amount), balance: r.balance, duplicate: r.duplicate,
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
