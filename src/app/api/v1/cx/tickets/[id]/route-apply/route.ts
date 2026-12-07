import { handleApiError, ok } from "@/lib/api-response";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { eq } from "drizzle-orm";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { applyRouting, getTicket, ticketToApi } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/tickets/:id/route-apply — aplica regras de roteamento agora. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await cxContext(request);
    assertCanWrite(ctx);
    const { id } = await params;
    const ticket = await getTicket(ctx.companyId, id);
    const logs = await applyRouting(ctx.companyId, actorOf(ctx), ticket);
    const [updated] = await db.select().from(cxTickets).where(eq(cxTickets.id, id)).limit(1);
    return ok({ ticket: ticketToApi(updated), logs });
  } catch (err) {
    return handleApiError(err);
  }
}
