import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTicketEvents, cxTicketMessages, cxTickets } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent, getTicket } from "@/lib/cx/service";
import { messageCreateSchema } from "@/lib/cx/validators";
import { sendCampaignMessage } from "@/lib/campaign-providers";
import { leads } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/tickets/:id/messages — resposta sai (e-mail via provedor existente) e fica registrada. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = messageCreateSchema.parse(body);
    const ticket = await getTicket(ctx.companyId, id);
    if (input.channel_message_id) {
      const [dup] = await db.select().from(cxTicketMessages)
        .where(and(eq(cxTicketMessages.companyId, ctx.companyId), eq(cxTicketMessages.channelMessageId, input.channel_message_id))).limit(1);
      if (dup) return ok({ deduped: true, message_id: dup.id });
    }
    const [msg] = await db.insert(cxTicketMessages).values({
      companyId: ctx.companyId, ticketId: id,
      direction: input.is_internal ? "internal" : "out",
      author: input.author, body: input.body, channel: ticket.channel,
      channelMessageId: input.channel_message_id || undefined,
      attachments: input.attachments, isInternal: input.is_internal,
    }).returning();
    if (!ticket.firstRespondedAt && !input.is_internal) {
      await db.update(cxTickets).set({ firstRespondedAt: new Date(), updatedAt: new Date() }).where(eq(cxTickets.id, id));
    }
    let outbound: Record<string, unknown> | null = null;
    if (!input.is_internal && ticket.channel === "email" && ticket.leadId) {
      const [lead] = await db.select().from(leads).where(eq(leads.id, ticket.leadId)).limit(1);
      if (lead?.email) {
        const result = await sendCampaignMessage({ channel: "email", recipient: lead.email, subject: `Re: ${ticket.subject}`, body: input.body });
        outbound = { provider: result.provider, simulated: result.simulated ?? false, ok: result.ok };
      }
    }
    await db.insert(cxTicketEvents).values({
      companyId: ctx.companyId, ticketId: id, type: "message", payload: { message_id: msg.id }, actor: actorOf(ctx),
    });
    await emitEvent(ctx.companyId, actorOf(ctx), "ticket.message", { ticket_id: id, message_id: msg.id }, "ticket", id);
    return ok({ message_id: msg.id, direction: msg.direction, outbound }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
