import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igEvents } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { getPlayer, num } from "@/lib/igaming/core";
import { ingestEvent } from "@/lib/igaming/service";
import { eventIngestSchema, normalizeEventInput } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/events?type=&player_id=&limit= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const type = url.searchParams.get("type");
    const playerId = url.searchParams.get("player_id");
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const rows = await db.select().from(igEvents)
      .where(and(eq(igEvents.companyId, companyId),
        ...(type ? [eq(igEvents.type, type)] : []),
        ...(playerId ? [eq(igEvents.playerId, playerId)] : [])))
      .orderBy(desc(igEvents.occurredAt)).limit(limit);
    return ok(rows.map((e) => ({
      id: e.id, event_id: e.eventId, type: e.type, player_id: e.playerId, lead_id: e.leadId,
      payload: e.payload, occurred_at: e.occurredAt, received_at: e.receivedAt,
    })));
  } catch (err) { return handleApiError(err); }
}

/**
 * POST /api/v1/igaming/events — ingestão do event bus (idempotente por event_id).
 * Tipos: player.registered, deposit.completed, bet.placed, bet.settled,
 * withdrawal.requested, session.started/ended, bonus.claimed, level.up, …
 *
 * Também aceita o contrato da spec v2 (§4.1):
 *   { event_id, event_name, player_id (ID do operador), timestamp, properties }
 * — player_id não-UUID é resolvido/criado como external_player_id; nomes
 * snake_case (deposit_completed, user_registered, …) são mapeados para os
 * tipos canônicos. Resposta 201 (processado) / 200 (duplicado).
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = normalizeEventInput(eventIngestSchema.parse(body));
    if (input.playerId) await getPlayer(ctx.companyId, input.playerId);
    const r = await ingestEvent(ctx.companyId, actorOfIg(ctx), input);
    void num;
    return ok({
      event_id: r.event.eventId, id: r.event.id, type: r.event.type,
      duplicate: r.duplicate, player_id: r.event.playerId, effects: r.effects,
    }, r.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}
