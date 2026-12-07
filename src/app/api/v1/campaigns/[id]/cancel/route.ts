import { handleApiError, ok } from "@/lib/api-response";
import { authenticateCampaign } from "@/lib/campaign-api-auth";
import { campaignToApi, cancelCampaign, getCampaignStats } from "@/lib/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/campaigns/:id/cancel — cancela; pendentes viram skipped. */
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    await authenticateCampaign(request, id);
    const campaign = await cancelCampaign(id);
    return ok(campaignToApi(campaign, await getCampaignStats(id)));
  } catch (err) {
    return handleApiError(err);
  }
}
