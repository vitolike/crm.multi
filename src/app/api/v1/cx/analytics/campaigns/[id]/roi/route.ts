import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { campaignDeliveries, campaigns, cxEmailEvents } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { attributeRevenue, roi as roiCalc, type AttributionEvent } from "@/lib/cx/domain";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/cx/analytics/campaigns/:id/roi?model=first|last|linear&revenue=&cost=
 * Receita atribuída vem de cliques (conversões) distribuídas aos touches da campanha;
 * revenue/cost podem ser informados (settings da campanha como fallback).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { id } = await params;
    const [campaign] = await db.select().from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.companyId, companyId))).limit(1);
    if (!campaign) throw notFound("Campanha");
    const url = new URL(request.url);
    const model = (["first", "last", "linear"].includes(url.searchParams.get("model") ?? "") ? url.searchParams.get("model") : "last") as "first" | "last" | "linear";
    const settings = (campaign.settings ?? {}) as Record<string, unknown>;
    const revenueTotal = Number(url.searchParams.get("revenue") ?? settings.revenue ?? campaign.audienceCount ?? 0) || 0;
    const cost = Number(url.searchParams.get("cost") ?? settings.cost ?? 0) || 0;
    const deliveries = await db.select().from(campaignDeliveries).where(eq(campaignDeliveries.campaignId, id));
    const deliveryIds = deliveries.map((d) => d.id);
    const clicks = deliveryIds.length
      ? await db.select().from(cxEmailEvents).where(and(eq(cxEmailEvents.companyId, companyId), eq(cxEmailEvents.type, "click"), inArray(cxEmailEvents.deliveryId, deliveryIds)))
      : [];
    const clickedLeads = Array.from(new Set(clicks.map((c) => c.leadId).filter((v): v is string => Boolean(v))));
    const events: AttributionEvent[] = [
      ...deliveries.filter((d) => d.leadId).map((d) => ({
        type: "touch" as const, campaign: id, contact_id: d.leadId ?? undefined,
        ts: d.sentAt?.getTime() ?? d.createdAt.getTime(),
      })),
      ...clickedLeads.map((leadId) => ({
        type: "conversion" as const, contact_id: leadId,
        revenue: clickedLeads.length ? revenueTotal / clickedLeads.length : 0,
      })),
    ];
    const attributed = attributeRevenue(events, model);
    const revenue = attributed[id] ?? 0;
    return ok({
      campaign_id: id, model, revenue_attributed: Math.round(revenue * 100) / 100,
      cost, roi: roiCalc(revenue, cost), conversions: clickedLeads.length,
      deliveries: deliveries.length,
    });
  } catch (err) { return handleApiError(err); }
}
