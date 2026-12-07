import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBroadcasts, chatConversations, chatFlows, leads } from "@/db/schema";

export interface ChatAnalytics {
  conversations_total: number;
  conversations_open: number;
  conversations_high_priority: number;
  contacts_total: number;
  contacts_active_30d: number;
  flows_active: number;
  by_channel: Array<{ channel: string; conversations: number }>;
  top_flows: Array<{ id: string; name: string; conversations: number }>;
  broadcasts_sent: number;
  broadcasts_delivered: number;
  broadcasts_recipients: number;
  messages_series: Array<{ day: string; users: number; bots: number }>;
}

export async function getChatAnalytics(companyId: string): Promise<ChatAnalytics> {
  const since14d = new Date(Date.now() - 14 * 24 * 3600_000);
  const since30d = new Date(Date.now() - 30 * 24 * 3600_000);

  const [convTotal] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(eq(chatConversations.companyId, companyId));
  const [convOpen] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.status, "open")));
  const [convHigh] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.priority, "high")));

  const [chatContacts] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(eq(leads.companyId, companyId), isNotNull(leads.chatChannel)));
  const [active30d] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(leads)
    .where(
      and(
        eq(leads.companyId, companyId),
        isNotNull(leads.chatChannel),
        gte(leads.lastInteractionAt, since30d),
      ),
    );

  const byChannel = await db
    .select({ channel: chatConversations.channel, n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(eq(chatConversations.companyId, companyId))
    .groupBy(chatConversations.channel);

  const flowUsage = await db
    .select({ flowId: chatConversations.flowId, n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(and(eq(chatConversations.companyId, companyId), isNotNull(chatConversations.flowId)))
    .groupBy(chatConversations.flowId)
    .orderBy(desc(sql`count(*)`))
    .limit(8);

  let topFlows: ChatAnalytics["top_flows"] = [];
  if (flowUsage.length) {
    const flows = await db.select().from(chatFlows).where(eq(chatFlows.companyId, companyId));
    const byId = new Map(flows.map((f) => [f.id, f.name]));
    topFlows = flowUsage
      .filter((r) => r.flowId)
      .map((r) => ({ id: r.flowId as string, name: byId.get(r.flowId as string) ?? "(fluxo removido)", conversations: Number(r.n) }));
  }

  const series = await db.execute(sql`
    SELECT to_char(date_trunc('day', m.created_at), 'YYYY-MM-DD') AS day,
           count(*) FILTER (WHERE m.role = 'user')::int AS users,
           count(*) FILTER (WHERE m.role IN ('bot','agent'))::int AS bots
    FROM crm_multi.chat_messages m
    JOIN crm_multi.chat_conversations c ON c.id = m.conversation_id
    WHERE c.company_id = ${companyId} AND m.created_at >= ${since14d.toISOString()}
    GROUP BY 1 ORDER BY 1
  `);

  const [broadcastAgg] = await db
    .select({
      sent: sql<number>`count(*)::int`,
      delivered: sql<number>`coalesce(sum(delivered_count),0)::int`,
      recipients: sql<number>`coalesce(sum(recipient_count),0)::int`,
    })
    .from(chatBroadcasts)
    .where(and(eq(chatBroadcasts.companyId, companyId), eq(chatBroadcasts.status, "sent")));

  const [flowsActive] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(chatFlows)
    .where(and(eq(chatFlows.companyId, companyId), eq(chatFlows.isActive, true)));

  return {
    conversations_total: Number(convTotal?.n ?? 0),
    conversations_open: Number(convOpen?.n ?? 0),
    conversations_high_priority: Number(convHigh?.n ?? 0),
    contacts_total: Number(chatContacts?.n ?? 0),
    contacts_active_30d: Number(active30d?.n ?? 0),
    flows_active: Number(flowsActive?.n ?? 0),
    by_channel: byChannel.map((r) => ({ channel: r.channel, conversations: Number(r.n) })),
    top_flows: topFlows,
    broadcasts_sent: Number(broadcastAgg?.sent ?? 0),
    broadcasts_delivered: Number(broadcastAgg?.delivered ?? 0),
    broadcasts_recipients: Number(broadcastAgg?.recipients ?? 0),
    messages_series: (series as unknown as Array<Record<string, unknown>>).map((r) => ({
      day: String(r.day),
      users: Number(r.users ?? 0),
      bots: Number(r.bots ?? 0),
    })),
  };
}
