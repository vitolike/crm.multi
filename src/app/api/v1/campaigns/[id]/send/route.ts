import { handleApiError, ok } from "@/lib/api-response";
import { authenticateCampaign, readOptionalJson } from "@/lib/campaign-api-auth";
import { campaignToApi, getCampaign, getCampaignStats, sendCampaignNow } from "@/lib/campaigns";
import { campaignSendSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/campaigns/:id/send { limit? }
 * Enfileira (se necessario) e processa ate `limit` entregas pendentes.
 * Repetivel/retomavel: chame de novo (ou via /dispatch) ate remaining=0.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    await authenticateCampaign(request, id);
    const input = campaignSendSchema.parse({
      limit: 200,
      ...((await readOptionalJson(request)) as Record<string, unknown>),
    });
    const summary = await sendCampaignNow(id, input.limit);
    const campaign = await getCampaign(id);
    return ok({ campaign: campaignToApi(campaign, await getCampaignStats(id)), summary });
  } catch (err) {
    return handleApiError(err);
  }
}
