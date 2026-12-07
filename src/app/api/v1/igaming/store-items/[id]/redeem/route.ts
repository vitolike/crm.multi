import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, idempotencyKeyOf, igContext } from "@/lib/igaming/http";
import { redeemItem } from "@/lib/igaming/engagement";
import { num } from "@/lib/igaming/core";
import { redeemSchema } from "@/lib/igaming/validators";
import { notFound } from "@/lib/errors";

/** POST /api/v1/igaming/store-items/:id/redeem {player_id,idempotency_key} — resgate atômico. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = redeemSchema.parse({ ...body, idempotency_key: body.idempotency_key ?? idempotencyKeyOf(request) });
    const r = await redeemItem(ctx.companyId, actorOfIg(ctx), id, {
      playerId: input.player_id, idempotencyKey: input.idempotency_key, meta: input.meta,
    });
    if (!r.redemption) throw notFound("Resgate");
    return ok({
      redemption_id: r.redemption.id, item_id: r.redemption.itemId, player_id: r.redemption.playerId,
      points_spent: num(r.redemption.pointsSpent), status: r.redemption.status,
      bonus_id: r.redemption.bonusId, duplicate: r.duplicate,
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
