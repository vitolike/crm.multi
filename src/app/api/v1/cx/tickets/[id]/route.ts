import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTicketEvents, cxTicketMessages, cxTickets } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent, getTicket, ticketToApi } from "@/lib/cx/service";
import { ticketPatchSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/tickets/:id — ticket + mensagens + timeline de eventos. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { id } = await params;
    const ticket = await getTicket(companyId, id);
    const messages = await db.select().from(cxTicketMessages)
      .where(eq(cxTicketMessages.ticketId, id)).orderBy(asc(cxTicketMessages.createdAt));
    const events = await db.select().from(cxTicketEvents)
      .where(eq(cxTicketEvents.ticketId, id)).orderBy(asc(cxTicketEvents.createdAt));
    return ok({
      ...ticketToApi(ticket),
      messages: messages.map((m) => ({
        id: m.id, direction: m.direction, author: m.author, body: m.body, channel: m.channel,
        channel_message_id: m.channelMessageId, is_internal: m.isInternal, created_at: m.createdAt,
      })),
      events: events.map((e) => ({ id: e.id, type: e.type, payload: e.payload, actor: e.actor, created_at: e.createdAt })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/cx/tickets/:id {status,priority,assignee_id,queue_id,tags,subject} */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = ticketPatchSchema.parse(body);
    const ticket = await getTicket(ctx.companyId, id);
    const patch: Partial<typeof cxTickets.$inferInsert> = { updatedAt: new Date() };
    if (input.status) patch.status = input.status;
    if (input.priority) patch.priority = input.priority;
    if (input.assignee_id !== undefined) patch.assigneeId = input.assignee_id;
    if (input.queue_id !== undefined) patch.queueId = input.queue_id;
    if (input.tags) patch.tags = input.tags;
    if (input.subject) patch.subject = input.subject;
    if (input.status === "resolved" && !ticket.resolvedAt) patch.resolvedAt = new Date();
    const [updated] = await db.update(cxTickets).set(patch)
      .where(and(eq(cxTickets.id, id), eq(cxTickets.companyId, ctx.companyId))).returning();
    await db.insert(cxTicketEvents).values({
      companyId: ctx.companyId, ticketId: id, type: "updated", payload: input as Record<string, unknown>, actor: actorOf(ctx),
    });
    await emitEvent(ctx.companyId, actorOf(ctx), "ticket.updated", { ticket_id: id, fields: input }, "ticket", id);
    if (input.status === "resolved" || input.status === "closed") {
      await emitEvent(ctx.companyId, actorOf(ctx), "ticket.resolved", { ticket_id: id }, "ticket", id);
    }
    return ok(ticketToApi(updated));
  } catch (err) {
    return handleApiError(err);
  }
}
