import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTicketArticleLinks } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  ticket_id: z.string().uuid(),
  resolved: z.boolean().default(false),
});

/** POST /api/v1/cx/kb/articles/:id/link {ticket_id,resolved} */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const [row] = await db.insert(cxTicketArticleLinks).values({
      companyId: ctx.companyId, ticketId: input.ticket_id, articleId: id, resolved: input.resolved,
    }).returning();
    return ok({ id: row.id, ticket_id: row.ticketId, article_id: row.articleId, resolved: row.resolved }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
