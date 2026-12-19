import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { parseTopActiveParams, topActiveLeads } from "@/lib/lists";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): top-N varre a base de leads (milhões de linhas); a janela
// de 300s cobre o scan mesmo com banco remoto.
export const maxDuration = 300;

/**
 * GET /api/v1/lists/top-active
 *   ?metric=score_geral|depositos_qtd|depositos_total_brl|jogadas_qtd|
 *          apostado_total_brl|ultima_jogada|ultimo_deposito
 *   &window_days=30 (só recência) &niche_id=&status=&faixa=&q=
 *   &limit=50 (máx 200) &offset=0
 *
 * Ranking dos leads com mais movimentação (depósitos, jogadas, valores,
 * última atividade) sobre os campos mov_* do metadata. Retorna rows +
 * has_more (paginação por offset; sem COUNT total — a base é grande).
 */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const params = parseTopActiveParams({
      metric: url.searchParams.get("metric") ?? undefined,
      window_days: url.searchParams.get("window_days") ?? undefined,
      niche_id: url.searchParams.get("niche_id") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      faixa: url.searchParams.get("faixa") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    });
    const result = await topActiveLeads(companyId, params);
    return ok(result);
  } catch (err) { return handleApiError(err); }
}