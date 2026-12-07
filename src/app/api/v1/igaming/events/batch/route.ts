import { z } from "zod";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { ingestBatch } from "@/lib/igaming/service";
import { eventIngestSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ events: z.array(eventIngestSchema).min(1).max(500) });

/** POST /api/v1/igaming/events/batch {events:[...]} — ingestão em lote (até 500). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = schema.parse(body);
    const r = await ingestBatch(ctx.companyId, actorOfIg(ctx), input.events.map((e) => ({
      eventId: e.event_id, type: e.type, playerId: e.player_id ?? null,
      externalPlayerId: e.external_player_id ?? null, leadId: e.lead_id ?? null,
      payload: e.payload as Record<string, unknown>, occurredAt: e.occurred_at ?? null,
    })));
    return ok({ total: r.total, processed: r.processed, duplicates: r.duplicates });
  } catch (err) { return handleApiError(err); }
}
