import { assertCompanyScope, authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import {
  campaignToApi,
  deleteCampaign,
  getCampaignDetail,
  getCampaignStats,
  updateCampaign,
} from "@/lib/campaigns";
import { forbidden } from "@/lib/errors";
import { campaignPatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/campaigns/:id — detalhe + stats de entregas. */
export async function GET(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const { campaign, company, niche } = await getCampaignDetail(id);
    assertCompanyScope(auth, campaign.companyId);
    if (auth.companyId && campaign.companyId !== auth.companyId) {
      throw forbidden("Esta API Key esta restrita a outra empresa.");
    }
    return ok({
      ...campaignToApi(campaign, await getCampaignStats(campaign.id)),
      company: company ? { id: company.id, slug: company.slug, name: company.name } : null,
      niche: niche ? { id: niche.id, slug: niche.slug, name: niche.name } : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/campaigns/:id — edita rascunho/agendada (antes do enfileiramento). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const patch = campaignPatchSchema.parse(await readJson(request));
    assertCompanyScope(auth, patch.company_id);
    const campaign = await updateCampaign(id, patch);
    assertCompanyScope(auth, campaign.companyId);
    return ok(campaignToApi(campaign, await getCampaignStats(campaign.id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/campaigns/:id — exclui (nao permite campanha em envio). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const auth = await authenticate(request);
    const { id } = await params;
    const { campaign } = await getCampaignDetail(id);
    assertCompanyScope(auth, campaign.companyId);
    await deleteCampaign(id);
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}

