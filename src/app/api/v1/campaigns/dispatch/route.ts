import { authenticate } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api-response";
import { readOptionalJson } from "@/lib/campaign-api-auth";
import { dispatchDueCampaigns } from "@/lib/campaigns";
import { campaignSendSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/campaigns/dispatch { limit? }  (limit = por campanha, padrao 100)
 * Processa campanhas agendadas vencidas e continua lotes `sending`.
 * Pensado para cron externo (ex.: curl a cada minuto). Chave restrita a uma
 * empresa processa somente campanhas dela.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const input = campaignSendSchema.parse({
      limit: 100,
      ...((await readOptionalJson(request)) as Record<string, unknown>),
    });
    const summaries = await dispatchDueCampaigns(input.limit, auth.companyId);
    return ok({ processed_campaigns: summaries.length, summaries });
  } catch (err) {
    return handleApiError(err);
  }
}
