import { handleApiError, ok } from "@/lib/api-response";
import { authenticateChat } from "@/lib/chat/auth";
import { LIST_METRICS } from "@/lib/lists";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/lists/metrics — catálogo de métricas do módulo Listas
 * (score composto, depósitos, jogadas, valores, recência). Use em
 * GET /api/v1/lists/top-active?metric=<key>.
 *
 * Catálogo global: autentica (API Key ou sessão) mas não exige company_id.
 */
export async function GET(request: Request) {
  try {
    await authenticateChat(request);
    return ok({
      metrics: Object.values(LIST_METRICS),
      note: "Métricas de total são acumulado vitalício (snapshot importado em metadata mov_*); a janela (window_days) vale só para métricas de recência.",
    });
  } catch (err) { return handleApiError(err); }
}