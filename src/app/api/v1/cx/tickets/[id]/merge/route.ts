import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTicketMessages, cxTickets } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent, getTicket, ticketToApi } from "@/lib/cx/service";
import { unprocessable } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/tickets/:id/merge {other_id} — funde other em :id e fecha o outro. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<{ other_id?: string; company_id?: string }>(request);
    const ctx = await cxContext(request, body.company_id ?? null);
    assertCanWrite(ctx);
    const { id } = await params;
    if (!body.other_id) throw unprocessable("other_id é obrigatório.");
    const target = await getTicket(ctx.companyId, id);
    const other = await getTicket(ctx.companyId, body.other_id);
    await db.update(cxTicketMessages).set({ ticketId: id }).where(eq(cxTicketMessages.ticketId, other.id));
    await db.update(cxTickets).set({ status: "closed", deletedAt: new Date(), updatedAt: new Date() }).where(eq(cxTickets.id, other.id));
    await emitEvent(ctx.companyId, actorOf(ctx), "ticket.merged", { from: other.id, to: id }, "ticket", id);
    return ok(ticketToApi(target));
  } catch (err) {
    return handleApiError(err);
  }
}
