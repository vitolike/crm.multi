import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { runRfmBatch } from "@/lib/igaming/engagement";
import { rfmRunSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): job em chunks — cada chamada cabe folgado na janela de 300s.
export const maxDuration = 300;

/**
 * POST /api/v1/igaming/rfm/run {window_days?, limit?, offset?} — job RFM
 * (spec 2.2.4): scores 1–5 de Recência/Frequência/Valor + cluster
 * (champions/loyal/potential/at_risk/hibernating/new).
 *
 * **Em chunks** (Vercel: function não roda base inteira em 300s): cada
 * chamada processa até `limit` jogadores (padrão 500) e devolve
 * `next_offset`/`done` — o cron repete até `done: true`. Os scores ficam em
 * ig_players.rfm_score/rfm_cluster e alimentam segmentos/regras/jornadas.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = rfmRunSchema.parse(body);
    const result = await runRfmBatch(ctx.companyId, actorOfIg(ctx), {
      windowDays: input.window_days, limit: input.limit, offset: input.offset,
    });
    return ok(result);
  } catch (err) { return handleApiError(err); }
}