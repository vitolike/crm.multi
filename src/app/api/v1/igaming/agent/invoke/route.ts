import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMessages, igPlayerScores } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { buildPlayerContext, findPlayerByExternal, getPlayer } from "@/lib/igaming/core";
import { campaignAnalytics, playerToApi } from "@/lib/igaming/service";
import { agentInvokeSchema } from "@/lib/igaming/validators";
import { draftTemplate, suggestSegments } from "@/lib/igaming/agent";
import { unprocessable } from "@/lib/errors";
import type { Ctx } from "@/lib/igaming/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/agent/invoke {tool, args} — execução das ferramentas
 * do manifest GET /agent/tools (spec 2.6, camada de IA/agentes). Helpers
 * determinísticos em src/lib/igaming/agent.ts; um LLM real pode plugar por
 * trás do mesmo contrato sem alterar consumers (ex.: mcp-server).
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = agentInvokeSchema.parse(body);
    const args = input.args as Ctx;

    if (input.tool === "campaign_metrics") {
      return ok(await campaignAnalytics(ctx.companyId));
    }

    if (input.tool === "player_summary") {
      let player;
      if (args.player_id) player = await getPlayer(ctx.companyId, String(args.player_id));
      else if (args.external_player_id) {
        const found = await findPlayerByExternal(ctx.companyId, String(args.external_player_id));
        if (!found) throw unprocessable("Jogador não encontrado.");
        player = found;
      } else throw unprocessable("Informe player_id ou external_player_id.");
      const { ctx: playerCtx, features } = await buildPlayerContext(ctx.companyId, player);
      const scores = await db.select().from(igPlayerScores)
        .where(and(eq(igPlayerScores.companyId, ctx.companyId), eq(igPlayerScores.playerId, player.id)))
        .orderBy(desc(igPlayerScores.createdAt)).limit(20);
      const messages = await db.select().from(igMessages)
        .where(and(eq(igMessages.companyId, ctx.companyId), eq(igMessages.playerId, player.id)))
        .orderBy(desc(igMessages.createdAt)).limit(5);
      return ok({
        player: playerToApi(player),
        aggregates: {
          bets_7d: playerCtx.bets_7d, bets_30d: playerCtx.bets_30d,
          deposits_30d: playerCtx.deposits_30d, deposit_sum_30d: playerCtx.deposit_sum_30d,
          ggr_30d: playerCtx.ggr_30d, sessions_7d: playerCtx.sessions_7d,
        },
        features: {
          days_since_last_bet: features.days_since_last_bet,
          days_since_last_deposit: features.days_since_last_deposit,
          tenure_days: features.tenure_days,
        },
        scores: scores.map((s) => ({
          model: s.modelKey, version: s.modelVersion, score: s.score,
          explanations: s.explanations, created_at: s.createdAt,
        })),
        rfm: { score: player.rfmScore || null, cluster: player.rfmCluster || null },
        recent_messages: messages.map((m) => ({
          id: m.id, channel: m.channel, status: m.status, created_at: m.createdAt,
        })),
      });
    }

    if (input.tool === "draft_template") {
      return ok({ template: draftTemplate(args), variables: ["{{player.first_name}}", "{{player.level}}", "{{player.points}}", "{{cta_url}}"] });
    }

    // suggest_segments
    return ok({ segments: suggestSegments(args) });
  } catch (err) { return handleApiError(err); }
}