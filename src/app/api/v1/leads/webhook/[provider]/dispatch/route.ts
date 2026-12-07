import { z } from "zod";
import { authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { retryFailedWebhookDeliveries } from "@/lib/lead-io-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dispatchSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional().default(20),
});

/**
 * POST /api/v1/leads/webhook/:provider/dispatch {limit}
 * Reprocessa entregas que falharam (DLQ, ate 3 tentativas). Autenticado por
 * API Key; chave restrita a empresa so reprocessa as entregas dela.
 * Dica de cron: rode a cada minuto junto com /api/v1/campaigns/dispatch.
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    const auth = await authenticate(request);
    const { limit } = dispatchSchema.parse(await readJson(request).catch(() => ({})));
    const processed = await retryFailedWebhookDeliveries(
      limit,
      scopedCompanyId(auth, undefined) ?? null,
      decodeURIComponent(provider),
    );
    return ok({ processed });
  } catch (err) {
    return handleApiError(err);
  }
}
