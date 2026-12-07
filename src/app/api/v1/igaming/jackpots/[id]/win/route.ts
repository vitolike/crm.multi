import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { payJackpot, num } from "@/lib/igaming/core";
import { jackpotWinSchema } from "@/lib/igaming/validators";
import { getJackpotRow } from "@/lib/igaming/serializers";

/** POST /api/v1/igaming/jackpots/:id/win {player_id,bet_id} — pagamento atômico (idempotente). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getJackpotRow(ctx.companyId, id);
    const input = jackpotWinSchema.parse(body);
    const r = await payJackpot(ctx.companyId, actorOfIg(ctx), id, input.player_id, input.bet_id);
    return ok({
      win_id: r.win.id, jackpot_id: id, player_id: input.player_id,
      amount: num(r.win.amount), tier: r.win.tier, duplicate: r.duplicate,
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
