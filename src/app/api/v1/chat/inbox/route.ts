import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatConversations, leads } from "@/db/schema";
import { handleApiError, okList } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { conversationToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/inbox — lista conversas (filtros status/channel/priority/assigned/q). */
export async function GET(request: Request) {
  try {
    const { auth, companyId } = await chatContext(request);
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const channel = url.searchParams.get("channel");
    const priority = url.searchParams.get("priority");
    const assigned = url.searchParams.get("assigned");
    const q = url.searchParams.get("q");
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "30") || 30));

    const conditions = [eq(chatConversations.companyId, companyId)];
    if (status) conditions.push(eq(chatConversations.status, status));
    if (channel) conditions.push(eq(chatConversations.channel, channel));
    if (priority) conditions.push(eq(chatConversations.priority, priority));
    if (assigned) conditions.push(eq(chatConversations.assignedTo, assigned === "me" ? auth.userId ?? "" : assigned));

    let rows = await db
      .select({ conv: chatConversations, lead: leads })
      .from(chatConversations)
      .leftJoin(leads, eq(chatConversations.leadId, leads.id))
      .where(and(...conditions))
      .orderBy(desc(chatConversations.lastMessageAt))
      .limit(q ? 500 : limit)
      .offset(q ? 0 : (page - 1) * limit);

    if (q) {
      const needle = `%${q}%`;
      rows = rows.filter(
        ({ lead }) =>
          lead &&
          (ilikeMatch(lead.name, needle) || ilikeMatch(lead.email, needle) || ilikeMatch(lead.phone, needle)),
      );
      rows = rows.slice((page - 1) * limit, page * limit);
    }

    const items = rows.map(({ conv, lead }) => conversationToApi(conv, lead));
    return okList(items, { page, limit, total: items.length, pages: Math.max(1, Math.ceil(items.length / limit)) });
  } catch (err) {
    return handleApiError(err);
  }
}

function ilikeMatch(value: string | null | undefined, pattern: string): boolean {
  if (!value) return false;
  const needle = pattern.replace(/%/g, "").toLowerCase();
  return value.toLowerCase().includes(needle);
}
