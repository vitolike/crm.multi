import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igBonuses } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { findPlayerByExternal, getPlayer, grantBonus, num } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { bonusGrantSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { bonusToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/bonuses?player_id=&status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const playerId = url.searchParams.get("player_id");
    const status = url.searchParams.get("status");
    const rows = await db.select().from(igBonuses)
      .where(and(eq(igBonuses.companyId, companyId),
        ...(playerId ? [eq(igBonuses.playerId, playerId)] : []),
        ...(status ? [eq(igBonuses.status, status as typeof igBonuses.$inferSelect.status)] : [])))
      .orderBy(desc(igBonuses.createdAt)).limit(200);
    return ok(rows.map(bonusToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/bonuses — concessão idempotente por grant_id (respeita orçamento). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = bonusGrantSchema.parse(body);
    const player = input.player_id
      ? await getPlayer(ctx.companyId, input.player_id)
      : input.external_player_id ? await findPlayerByExternal(ctx.companyId, input.external_player_id) : null;
    if (!player) throw notFound("Jogador");
    const r = await grantBonus(ctx.companyId, actorOfIg(ctx), {
      playerId: player.id, templateId: input.template_id ?? null,
      templateCode: input.template_code ?? null, grantId: input.grant_id,
      amount: input.amount, amountStrategy: input.amount_strategy,
      depositAmount: input.deposit_amount, campaignRef: input.campaign_ref, meta: input.meta,
    });
    return ok({ ...bonusToApi(r.bonus), duplicate: r.duplicate }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}
