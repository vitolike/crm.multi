import { handleApiError, ok, readJson } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { processWebhook } from "@/lib/lead-io-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/leads/webhook/:provider
 * Entrada de leads por integracao (ManyChat, Zapier, Make, Typeform, Google
 * Forms, custom). O segredo identifica empresa+nicho (mapeamento salvo por
 * provider — tela Integracoes/webhooks ou tabela lead_webhook_mappings):
 *   header x-webhook-secret: <segredo>   (ou Authorization: Bearer <segredo>)
 * O payload e mapeado por JSON path -> campo (ex.: first_name->name) e faz
 * upsert no lead (mesma deduplicacao da API). Falhas vao para a DLQ
 * (lead_webhook_deliveries) e podem ser reprocessadas via
 * POST /api/v1/leads/webhook/:provider/dispatch.
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    const url = new URL(request.url);
    const authHeader = request.headers.get("authorization") ?? "";
    const presentedSecret =
      request.headers.get("x-webhook-secret") ||
      request.headers.get("x-crm-webhook-secret") ||
      (authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : null) ||
      url.searchParams.get("secret");

    const payload = await readJson<Record<string, unknown>>(request);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AppError(400, "invalid_payload", "Payload do webhook deve ser um objeto JSON.");
    }
    const result = await processWebhook({
      provider: decodeURIComponent(provider),
      presentedSecret,
      payload,
    });
    return ok(
      { lead_id: result.leadId, action: result.action, delivery_id: result.deliveryId },
      result.action === "created" ? 201 : 200,
    );
  } catch (err) {
    return handleApiError(err);
  }
}
