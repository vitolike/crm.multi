import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { journeyAbResults } from "@/lib/igaming/engagement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/igaming/journeys/:id/ab-results — métricas por variante
 * (spec 2.6): runs, enviados, abertos, cliques, convertidos (depósitos
 * atribuídos em até 24h), open_rate/ctr/conv_rate + preview da decisão
 * (uplift vs. holdout com teste z).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    return ok(await journeyAbResults(companyId, id));
  } catch (err) { return handleApiError(err); }
}