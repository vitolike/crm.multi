import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayers } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, buildPlayerContext, getPlayer } from "@/lib/igaming/core";
import { playerToApi } from "@/lib/igaming/service";
import { playerPatchSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/players/:id — perfil + agregados + features de IA. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const player = await getPlayer(companyId, id);
    const { ctx, features, lead } = await buildPlayerContext(companyId, player);
    return ok({
      ...playerToApi(player),
      name: lead?.name ?? null, email: lead?.email ?? null, phone: lead?.phone ?? null,
      aggregates: {
        bets_7d: ctx.bets_7d, bets_7d_sum: ctx.bets_7d_sum, bets_30d: ctx.bets_30d,
        deposits_30d: ctx.deposits_30d, deposit_sum_30d: ctx.deposit_sum_30d,
        sessions_7d: ctx.sessions_7d, ggr_30d: ctx.ggr_30d,
      },
      features,
    });
  } catch (err) { return handleApiError(err); }
}

/** PATCH /api/v1/igaming/players/:id — perfil, tags, atributos, consentimentos. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = playerPatchSchema.parse(body);
    const player = await getPlayer(ctx.companyId, id);
    const patch: Partial<typeof igPlayers.$inferInsert> = { updatedAt: new Date() };
    if (input.country !== undefined) patch.country = input.country;
    if (input.currency !== undefined) patch.currency = input.currency;
    if (input.language !== undefined) patch.language = input.language;
    if (input.timezone !== undefined) patch.timezone = input.timezone;
    if (input.kyc_status !== undefined) patch.kycStatus = input.kyc_status;
    if (input.vip_tier !== undefined) patch.vipTier = input.vip_tier;
    if (input.tags !== undefined) patch.tags = input.tags;
    if (input.level !== undefined) patch.level = input.level;
    if (input.self_excluded !== undefined) patch.selfExcluded = input.self_excluded;
    if (input.attributes !== undefined) patch.attributes = { ...(player.attributes as object), ...input.attributes };
    if (input.consents !== undefined) patch.consents = { ...(player.consents as object), ...input.consents };
    const [row] = await db.update(igPlayers).set(patch).where(eq(igPlayers.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "player.updated", "player", id, { fields: Object.keys(patch) });
    return ok(playerToApi(row));
  } catch (err) { return handleApiError(err); }
}
