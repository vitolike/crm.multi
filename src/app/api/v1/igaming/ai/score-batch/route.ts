import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { scorePlayer } from "@/lib/igaming/ai";
import { listPlayers } from "@/lib/igaming/core";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  model_key: z.enum(["churn", "ltv", "next_best", "anomaly"]).optional(),
  limit: z.number().int().min(1).max(5000).default(500),
});

/** POST /api/v1/igaming/ai/score-batch {model_key?,limit} — scoring em lote (job diário via dispatch/cron). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = schema.parse(body ?? {});
    const players = await listPlayers(ctx.companyId, input.limit);
    let scored = 0;
    const churnHigh: string[] = [];
    for (const p of players) {
      const scores = await scorePlayer(ctx.companyId, actorOfIg(ctx), p, input.model_key);
      scored++;
      const churn = scores.find((s) => s.model_key === "churn");
      if (churn && churn.score >= 0.7) churnHigh.push(p.id);
    }
    return ok({ scored_players: scored, churn_high_count: churnHigh.length, churn_high_player_ids: churnHigh.slice(0, 100) });
  } catch (err) { return handleApiError(err); }
}
