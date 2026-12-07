import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTicketMessages, leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { createTicket } from "@/lib/cx/service";
import { ingestSchema } from "@/lib/cx/validators";
import { getContactTags } from "@/lib/chat/contacts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/cx/ingest/:channel — entrada multicanal normalizada p/ ticket+mensagem.
 * Deduplicação por external_id (channel_message_id) e threading por in_reply_to.
 * Canais: email | chat | whatsapp | instagram | web_form | api | phone.
 */
export async function POST(request: Request, { params }: { params: Promise<{ channel: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const { channel } = await params;
    const input = ingestSchema.parse(body);
    if (input.external_id) {
      const [dup] = await db.select().from(cxTicketMessages)
        .where(and(eq(cxTicketMessages.companyId, ctx.companyId), eq(cxTicketMessages.channelMessageId, input.external_id))).limit(1);
      if (dup) return ok({ deduped: true, ticket_id: dup.ticketId, message_id: dup.id });
    }
    if (input.in_reply_to) {
      const [ref] = await db.select().from(cxTicketMessages)
        .where(and(eq(cxTicketMessages.companyId, ctx.companyId), eq(cxTicketMessages.channelMessageId, input.in_reply_to))).limit(1);
      if (ref) {
        const [msg] = await db.insert(cxTicketMessages).values({
          companyId: ctx.companyId, ticketId: ref.ticketId, direction: "in",
          author: input.from_email || input.from_name, body: input.body, channel,
          channelMessageId: input.external_id || undefined,
        }).returning();
        return ok({ deduped: false, threaded: true, ticket_id: ref.ticketId, message_id: msg.id });
      }
    }
    let leadId = input.lead_id ?? null;
    if (!leadId && input.from_email) {
      const rows = await db.select().from(leads).where(eq(leads.companyId, ctx.companyId)).limit(500);
      const found = rows.find((l) => (l.email ?? "").toLowerCase() === input.from_email.toLowerCase());
      if (found) leadId = found.id;
    }
    const ticket = await createTicket(ctx.companyId, actorOf(ctx), {
      subject: input.subject || input.body.slice(0, 80) || `Contato via ${channel}`,
      description: input.body, channel, leadId,
    });
    if (input.external_id) {
      const msgs = await db.select().from(cxTicketMessages).where(eq(cxTicketMessages.ticketId, ticket.id)).limit(1);
      if (msgs[0]) await db.update(cxTicketMessages).set({ channelMessageId: input.external_id }).where(eq(cxTicketMessages.id, msgs[0].id));
    }
    void getContactTags;
    return ok({ deduped: false, ticket_id: ticket.id }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
