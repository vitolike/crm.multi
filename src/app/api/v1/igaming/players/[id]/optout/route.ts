import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayers } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, getPlayer } from "@/lib/igaming/core";
import { playerToApi } from "@/lib/igaming/service";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  channel: z.enum(["email", "sms", "whatsapp", "telegram", "push", "popup", "viber", "ivr", "all"]).optional(),
  opt_out: z.boolean().default(true),
});

/** POST /api/v1/igaming/players/:id/optout {channel?|all, opt_out} — consentimento por canal (GDPR). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const player = await getPlayer(ctx.companyId, id);
    const input = schema.parse(body);
    const channel = input.channel ?? "all";
    const consents = { ...(player.consents as Record<string, unknown>), [channel]: !input.opt_out };
    const [row] = await db.update(igPlayers).set({ consents, updatedAt: new Date() }).where(eq(igPlayers.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), input.opt_out ? "player.optout" : "player.optin", "player", id, { channel });
    return ok(playerToApi(row));
  } catch (err) { return handleApiError(err); }
}
