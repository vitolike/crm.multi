import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMessages } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { findPlayerByExternal, getPlayer, sendPlayerMessage } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { sendMessageSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/messages?channel=&status=&player_id=&limit= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const channel = url.searchParams.get("channel");
    const status = url.searchParams.get("status");
    const playerId = url.searchParams.get("player_id");
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const rows = await db.select().from(igMessages)
      .where(and(eq(igMessages.companyId, companyId),
        ...(channel ? [eq(igMessages.channel, channel)] : []),
        ...(status ? [eq(igMessages.status, status)] : []),
        ...(playerId ? [eq(igMessages.playerId, playerId)] : [])))
      .orderBy(desc(igMessages.createdAt)).limit(limit);
    return ok(rows.map((m) => ({
      id: m.id, player_id: m.playerId, lead_id: m.leadId, channel: m.channel,
      template_key: m.templateKey, subject: m.subject, body: m.body, status: m.status,
      provider: m.provider, provider_message_id: m.providerMessageId,
      fallback_from: m.fallbackFrom, error: m.error, sent_at: m.sentAt, created_at: m.createdAt,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/messages — envio multicanal com cascata de fallback. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = sendMessageSchema.parse(body);
    const player = input.player_id
      ? await getPlayer(ctx.companyId, input.player_id)
      : input.external_player_id ? await findPlayerByExternal(ctx.companyId, input.external_player_id) : null;
    if (!player) throw notFound("Jogador");
    const r = await sendPlayerMessage(ctx.companyId, actorOfIg(ctx), player, {
      channels: input.channels, templateKey: input.template_key,
      subject: input.subject, body: input.body, category: input.category, meta: input.meta,
    });
    return ok(r, r.delivered ? 201 : 202);
  } catch (err) { return handleApiError(err); }
}
