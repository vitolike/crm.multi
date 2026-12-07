import { and, desc, eq, ilike } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { createTicket, ticketToApi } from "@/lib/cx/service";
import { ticketCreateSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/tickets?status=&channel=&priority=&tag=&q=&assignee_id=&page=&limit= */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "30") || 30));
    const conditions = [eq(cxTickets.companyId, companyId)];
    const status = url.searchParams.get("status");
    const channel = url.searchParams.get("channel");
    const priority = url.searchParams.get("priority");
    const assignee = url.searchParams.get("assignee_id");
    const q = url.searchParams.get("q");
    if (status) conditions.push(eq(cxTickets.status, status as typeof cxTickets.$inferSelect.status));
    if (channel) conditions.push(eq(cxTickets.channel, channel));
    if (priority) conditions.push(eq(cxTickets.priority, priority as typeof cxTickets.$inferSelect.priority));
    if (assignee) conditions.push(eq(cxTickets.assigneeId, assignee));
    if (q) conditions.push(ilike(cxTickets.subject, `%${q}%`));
    const where = and(...conditions, );
    const rows = await db.select().from(cxTickets).where(where).orderBy(desc(cxTickets.createdAt)).limit(limit + 1).offset((page - 1) * limit);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const tag = url.searchParams.get("tag");
    const filtered = tag ? items.filter((t) => (t.tags ?? []).includes(tag)) : items;
    const cursor = url.searchParams.get("cursor");
    void cursor;
    return okList(filtered.map(ticketToApi), {
      page, limit, total: filtered.length, pages: hasMore ? page + 1 : page,
      next_cursor: hasMore ? String(page + 1) : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/cx/tickets */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = ticketCreateSchema.parse(body);
    const ticket = await createTicket(ctx.companyId, actorOf(ctx), {
      subject: input.subject, description: input.description, channel: input.channel,
      priority: input.priority, leadId: input.lead_id, conversationId: input.conversation_id,
      nicheId: input.niche_id, tags: input.tags, assigneeId: input.assignee_id, queueId: input.queue_id,
    });
    return ok(ticketToApi(ticket), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
