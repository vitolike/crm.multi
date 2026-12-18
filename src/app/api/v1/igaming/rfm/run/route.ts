import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { runRfmBatch } from "@/lib/igaming/engagement";
import { rfmRunSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/rfm/run {window_days?} — job RFM (spec 2.2.4):
 * recalcula scores 1–5 de Recência/Frequência/Valor + cluster
 * (champions/loyal/potential/at_risk/hibernating/new) para todos os
 * jogadores. Rodar via cron (recomendado: diário). Os scores ficam em
 * ig_players.rfm_score/rfm_cluster e disponíveis em segmentos/regras.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = rfmRunSchema.parse(body);
    const result = await runRfmBatch(ctx.companyId, actorOfIg(ctx), { windowDays: input.window_days });
    return ok(result);
  } catch (err) { return handleApiError(err); }
}