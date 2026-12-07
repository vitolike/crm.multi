import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, idempotencyKeyOf, igContext } from "@/lib/igaming/http";
import { applyLedger, getPlayer } from "@/lib/igaming/core";
import { pointsAdjustSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/players/:id/points {amount, idempotency_key|header Idempotency-Key} — crédito/débito manual de pontos. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getPlayer(ctx.companyId, id);
    const idemHeader = idempotencyKeyOf(request);
    const parsed = pointsAdjustSchema.parse({ ...body, idempotency_key: body.idempotency_key ?? idemHeader });
    const r = await applyLedger(ctx.companyId, actorOfIg(ctx), id, {
      account: "points", amount: parsed.amount, idempotencyKey: parsed.idempotency_key,
      referenceType: "manual_adjust", meta: { reason: parsed.reason },
    });
    return ok({ player_id: id, amount: parsed.amount, balance_after: r.balanceAfter, duplicate: r.duplicate, entry_id: r.entry.id });
  } catch (err) { return handleApiError(err); }
}
