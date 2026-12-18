import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { decideAbWinner } from "@/lib/igaming/engagement";
import { abDecideSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/journeys/:id/ab-decide {min_sample?, metric?}
 * Decide a variante vencedora (maior métrica com amostra mínima; significância
 * vs. holdout quando amostrado) e aplica o envio automático: percent_b vira
 * 100 (vencedora B) ou 0 (vencedora A), mantendo o holdout. Próximas entradas
 * na jornada já seguem a vencedora via split determinístico.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = abDecideSchema.parse(body);
    const result = await decideAbWinner(ctx.companyId, actorOfIg(ctx), id, input);
    return ok({ journey_id: result.journey_id, decision: result.decision, variants: result.variants });
  } catch (err) { return handleApiError(err); }
}