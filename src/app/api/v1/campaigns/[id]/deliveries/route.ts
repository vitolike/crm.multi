import { handleApiError, okList } from "@/lib/api-response";
import { authenticateCampaign } from "@/lib/campaign-api-auth";
import { listDeliveries } from "@/lib/campaigns";
import { deliveryListQuerySchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/campaigns/:id/deliveries?channel=&status=&page=&limit=
 * Entregas (fila/envio) da campanha, com nome do lead.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    await authenticateCampaign(request, id);
    const url = new URL(request.url);
    const query = deliveryListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const result = await listDeliveries(id, query);
    return okList(
      result.items.map((d) => ({
        id: d.id,
        campaign_id: d.campaignId,
        lead_id: d.leadId,
        lead_name: d.leadName,
        lead_email: d.leadEmail,
        lead_phone: d.leadPhone,
        channel: d.channel,
        recipient: d.recipient,
        subject: d.subject,
        body: d.body,
        status: d.status,
        provider: d.provider,
        provider_message_id: d.providerMessageId,
        error: d.error,
        attempts: d.attempts,
        sent_at: d.sentAt,
        created_at: d.createdAt,
        updated_at: d.updatedAt,
      })),
      { page: result.page, limit: result.limit, total: result.total, pages: result.pages },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
