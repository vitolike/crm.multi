import { handleApiError, ok } from "@/lib/api-response";
import { campaignEmailSettings, getCampaign } from "@/lib/campaigns";
import { authenticateEmailAccess, campaignEmailDocument, updateCampaignEmail } from "@/lib/email/service";
import { updateCampaignEmailSchema } from "@/lib/email/validators";
import { forbidden } from "@/lib/errors";
import { readJson } from "@/lib/api-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * PUT /api/v1/campaigns/:id/email
 * Persiste o documento do editor (blocos) + HTML/texto compilados no
 * servidor e a config de envio (provedor, From, reply-to).
 * Body: { document, subject, preheader?, from_name?, from_email?, reply_to?, provider? }
 */
export async function PUT(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const campaign = await getCampaign(id);
    const access = await authenticateEmailAccess(request, campaign);
    if (!access.canWrite) throw forbidden("Apenas admin/operator podem editar o e-mail da campanha.");

    const input = updateCampaignEmailSchema.parse(await readJson<unknown>(request));
    const updated = await updateCampaignEmail(id, input);
    const tpl = updated.templates?.email;
    return ok(
      {
        campaign_id: updated.id,
        subject: tpl?.subject ?? null,
        preheader: tpl?.preheader ?? null,
        blocks: tpl?.blocks ?? null,
        html: tpl?.html ?? null,
        text: tpl?.body ?? "",
        settings: updated.settings ?? {},
        updated_at: updated.updatedAt,
      },
      200,
      "E-mail da campanha salvo.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}

/** GET /api/v1/campaigns/:id/email — documento atual + config (p/ reabrir o editor). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const campaign = await getCampaign(id);
    await authenticateEmailAccess(request, campaign);
    const tpl = campaign.templates?.email;
    return ok({
      campaign_id: campaign.id,
      status: campaign.status,
      document: campaignEmailDocument(campaign),
      subject: tpl?.subject ?? "",
      preheader: tpl?.preheader ?? "",
      html: tpl?.html ?? null,
      settings: campaignEmailSettings(campaign),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
