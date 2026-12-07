import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTranscriptions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { createTranscription, emitEvent } from "@/lib/cx/service";
import { actorOf } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const segmentSchema = z.object({
  speaker: z.string().max(100).default("unknown"),
  start: z.number().default(0),
  end: z.number().default(0),
  text: z.string().max(10000).default(""),
  confidence: z.number().min(0).max(1).default(0.95),
});

const schema = z.object({
  ticket_id: z.string().uuid().optional().nullable(),
  lead_id: z.string().uuid().optional().nullable(),
  segments: z.array(segmentSchema).min(1).max(5000),
  consent: z.boolean(),
});

/**
 * POST /api/v1/cx/transcriptions (REST em chunks — substitui o WebSocket da spec,
 * indisponível em Route Handlers Next; mesmo contrato de segmentos/resumo).
 * chunks parciais: POST /api/v1/cx/transcriptions/:id/segments
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const row = await createTranscription(ctx.companyId, {
      ticketId: input.ticket_id, leadId: input.lead_id, segments: input.segments, consent: input.consent,
    });
    await emitEvent(ctx.companyId, actorOf(ctx), "transcription.completed", { transcription_id: row.id, ticket_id: row.ticketId }, "transcription", row.id);
    return ok({
      id: row.id, ticket_id: row.ticketId, lead_id: row.leadId, segments: row.segments,
      summary: row.summary, consent: row.consent, entities: row.entities,
    }, 201);
  } catch (err) { return handleApiError(err); }
}

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxTranscriptions).where(eq(cxTranscriptions.companyId, companyId));
    return ok(rows.map((r) => ({ id: r.id, ticket_id: r.ticketId, summary: r.summary, consent: r.consent, entities: r.entities, created_at: r.createdAt })));
  } catch (err) { return handleApiError(err); }
}
