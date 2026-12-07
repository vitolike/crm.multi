import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { getTicket, ticketToApi } from "@/lib/cx/service";
import { unprocessable } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/tickets/:id/csat {score:1-5} */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<{ score?: number; company_id?: string }>(request);
    const ctx = await cxContext(request, body.company_id ?? null);
    const { id } = await params;
    const score = Number(body.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) throw unprocessable("CSAT deve ser inteiro entre 1 e 5.");
    await getTicket(ctx.companyId, id);
    const [updated] = await db.update(cxTickets).set({ csat: score, updatedAt: new Date() }).where(eq(cxTickets.id, id)).returning();
    return ok(ticketToApi(updated));
  } catch (err) {
    return handleApiError(err);
  }
}
