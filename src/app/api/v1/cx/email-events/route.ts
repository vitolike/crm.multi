import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxEmailEvents, leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent } from "@/lib/cx/service";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  lead_id: z.string().uuid().optional().nullable(),
  delivery_id: z.string().uuid().optional().nullable(),
  type: z.enum(["delivered", "open", "click", "bounce", "unsubscribe", "complaint"]),
  meta: z.record(z.unknown()).default({}),
});

/**
 * POST /api/v1/cx/email-events — tracking. unsubscribe grava optout_email no lead
 * (metadata), bloqueando envios futuros (isLeadOptedOut das campanhas + jornadas).
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxEmailEvents).values({
      companyId: ctx.companyId, leadId: input.lead_id ?? undefined,
      deliveryId: input.delivery_id ?? undefined, type: input.type, meta: input.meta,
    }).returning();
    if (input.type === "unsubscribe" && input.lead_id) {
      const [lead] = await db.select().from(leads).where(eq(leads.id, input.lead_id)).limit(1);
      if (lead) {
        await db.update(leads).set({
          metadata: { ...((lead.metadata ?? {}) as Record<string, unknown>), optout_email: true },
        }).where(eq(leads.id, lead.id));
      }
    }
    await emitEvent(ctx.companyId, actorOf(ctx), `email.${input.type}`, { lead_id: input.lead_id, delivery_id: input.delivery_id });
    return ok({ id: row.id, type: row.type }, 201);
  } catch (err) { return handleApiError(err); }
}
