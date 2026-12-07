import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  campaignDeliveries, campaigns, chatConversations, cxArticles, cxTicketArticleLinks,
  cxTickets, leadActivities, leads,
} from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { leadCtx, ticketToApi } from "@/lib/cx/service";
import { notFound } from "@/lib/errors";
import { getContactTags } from "@/lib/chat/contacts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/customers/:leadId/360 — visão 360° do contato (lead). */
export async function GET(request: Request, { params }: { params: Promise<{ leadId: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { leadId } = await params;
    const [lead] = await db.select().from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.companyId, companyId))).limit(1);
    if (!lead) throw notFound("Lead");
    const tickets = await db.select().from(cxTickets)
      .where(and(eq(cxTickets.companyId, companyId), eq(cxTickets.leadId, leadId)))
      .orderBy(desc(cxTickets.createdAt)).limit(500);
    const conversations = await db.select().from(chatConversations)
      .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.leadId, leadId)))
      .orderBy(desc(chatConversations.lastMessageAt)).limit(50);
    const deliveries = await db.select({ d: campaignDeliveries, c: campaigns })
      .from(campaignDeliveries)
      .innerJoin(campaigns, eq(campaignDeliveries.campaignId, campaigns.id))
      .where(eq(campaignDeliveries.leadId, leadId)).limit(200);
    const activities = await db.select().from(leadActivities)
      .where(eq(leadActivities.leadId, leadId)).orderBy(desc(leadActivities.createdAt)).limit(100);
    const ticketIds = tickets.map((t) => t.id);
    const links = ticketIds.length
      ? await db.select().from(cxTicketArticleLinks).where(inArray(cxTicketArticleLinks.ticketId, ticketIds))
      : [];
    const articleIds = Array.from(new Set(links.map((l) => l.articleId)));
    const articles = articleIds.length
      ? await db.select().from(cxArticles).where(inArray(cxArticles.id, articleIds))
      : [];
    const openTickets = tickets.filter((t) => t.status !== "resolved" && t.status !== "closed").length;
    const csatVals = tickets.map((t) => t.csat).filter((v): v is number => v != null);
    const meta = (lead.metadata ?? {}) as Record<string, unknown>;
    return ok({
      ...leadCtx(lead, openTickets),
      tags: getContactTags(lead),
      consents: (meta.consents as Record<string, unknown> | undefined) ?? {
        email: lead.email ? !meta.optout_email : null,
      },
      ltv: typeof meta.ltv === "number" ? meta.ltv : null,
      churn_score: typeof meta.churn_score === "number" ? meta.churn_score : null,
      custom_fields: meta,
      ticket_count: tickets.length,
      open_tickets: openTickets,
      avg_csat: csatVals.length ? Math.round((csatVals.reduce((a, b) => a + b, 0) / csatVals.length) * 100) / 100 : null,
      tickets: tickets.map(ticketToApi),
      conversations: conversations.map((c) => ({
        id: c.id, channel: c.channel, status: c.status, priority: c.priority,
        assigned_to: c.assignedTo, last_message_at: c.lastMessageAt,
      })),
      campaigns_received: deliveries.map(({ d, c }) => ({
        campaign_id: c.id, campaign_name: c.name, channel: d.channel, status: d.status, sent_at: d.sentAt,
      })),
      articles_opened: articles.map((a) => ({ id: a.id, title: a.title, status: a.status })),
      recent_activity: activities.map((a) => ({
        id: a.id, type: a.type, title: a.title, description: a.description, actor: a.actor, created_at: a.createdAt,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
