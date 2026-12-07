import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { getTicket } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/tickets/:id/viewing — presença ("quem está vendo"). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await cxContext(request);
    const { id } = await params;
    const ticket = await getTicket(ctx.companyId, id);
    const actor = actorOf(ctx);
    const viewingBy = Array.from(new Set([...(ticket.viewingBy ?? []), actor]));
    await db.update(cxTickets).set({ viewingBy, updatedAt: new Date() }).where(eq(cxTickets.id, id));
    return ok({ viewing_by: viewingBy });
  } catch (err) {
    return handleApiError(err);
  }
}
