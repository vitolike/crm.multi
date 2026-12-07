import { handleApiError, ok, readJson } from "@/lib/api-response";
import { authenticateCampaign } from "@/lib/campaign-api-auth";
import { campaignToApi, getCampaignStats, scheduleCampaign } from "@/lib/campaigns";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const scheduleBodySchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }),
});

/** POST /api/v1/campaigns/:id/schedule { scheduled_at } — agenda (rascunho/agendada). */
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    await authenticateCampaign(request, id);
    const body = scheduleBodySchema.parse(await readJson(request));
    const campaign = await scheduleCampaign(id, new Date(body.scheduled_at));
    return ok(campaignToApi(campaign, await getCampaignStats(id)));
  } catch (err) {
    return handleApiError(err);
  }
}
