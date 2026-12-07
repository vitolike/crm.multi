import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayers } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { listPlayers, num, upsertPlayer } from "@/lib/igaming/core";
import { playerToApi } from "@/lib/igaming/service";
import { playerUpsertSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/players?limit=&external_player_id= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const external = url.searchParams.get("external_player_id");
    if (external) {
      const [p] = await db.select().from(igPlayers)
        .where(and(eq(igPlayers.companyId, companyId), eq(igPlayers.externalPlayerId, external))).limit(1);
      return ok(p ? playerToApi(p) : null);
    }
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 200) || 200));
    const rows = await listPlayers(companyId, limit);
    return ok(rows.map(playerToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/players — upsert por external_player_id (ou lead_id). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = playerUpsertSchema.parse(body);
    const { player, created } = await upsertPlayer(ctx.companyId, actorOfIg(ctx), {
      externalPlayerId: input.external_player_id ?? null,
      leadId: input.lead_id ?? undefined, country: input.country, currency: input.currency,
      language: input.language, timezone: input.timezone, kycStatus: input.kyc_status,
      vipTier: input.vip_tier, tags: input.tags,
      attributes: input.attributes as Record<string, unknown> | undefined,
      consents: input.consents as Record<string, unknown> | undefined,
    });
    void desc; void num;
    return ok(playerToApi(player), created ? 201 : 200);
  } catch (err) { return handleApiError(err); }
}
