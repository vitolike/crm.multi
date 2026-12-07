import { assertCompanyScope, authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import {
  campaignToApi,
  createCampaign,
  getCampaignStats,
  listCampaigns,
} from "@/lib/campaigns";
import { campaignCreateSchema, campaignListQuerySchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/campaigns?q=&company_id=&niche_id=&status=&channel=&page=&limit=
 * Lista campanhas (com stats de entregas). Chave restrita ve so a sua empresa.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    const url = new URL(request.url);
    const query = campaignListQuerySchema.parse(Object.fromEntries(url.searchParams));
    const result = await listCampaigns({
      ...query,
      company_id: scopedCompanyId(auth, query.company_id) ?? query.company_id,
    });
    return okList(
      result.items.map(({ campaign, stats }) => campaignToApi(campaign, stats)),
      { page: result.page, limit: result.limit, total: result.total, pages: result.pages },
    );
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/v1/campaigns
 * Cria campanha (rascunho, ou `scheduled` se scheduled_at informado).
 * channels: ["whatsapp"|"email"|"sms"|"telegram"]; templates por canal com
 * variaveis {{nome}}, {{primeiro_nome}}, {{email}}, {{telefone}}, {{empresa}},
 * {{nicho}}, {{status}}, {{score}} e chaves do metadata (ex.: {{player_id}}).
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const input = campaignCreateSchema.parse(await readJson(request));
    assertCompanyScope(auth, input.company_id);
    const campaign = await createCampaign(input, auth.keyName);
    return ok(campaignToApi(campaign, await getCampaignStats(campaign.id)), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
