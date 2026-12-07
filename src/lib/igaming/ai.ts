import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igAiModels, igPlayerScores, igPlayers, type IgPlayerRow } from "@/db/schema";
import {
  anomalyModel, auc, churnModel, driftCheck, ltvModel, nextBestAction,
  type Explanation, type PlayerFeatures,
} from "./domain";
import { audit, buildPlayerContext, moneyStr, num } from "./core";

export const AI_MODEL_KEYS = ["churn", "ltv", "next_best", "anomaly"] as const;
export type AiModelKey = (typeof AI_MODEL_KEYS)[number];

const MODEL_DESCRIPTIONS: Record<AiModelKey, string> = {
  churn: "P(inatividade 7/14/30d) — logístico explicável sobre RFM/recência",
  ltv: "GGR mensal projetado × meses restantes esperados (1-churn)",
  next_best: "Oferta/canal por regras auditáveis sobre churn, pontos e FTD",
  anomaly: "Z-score da última aposta + burst de apostas na hora",
};

export async function ensureAiModels(companyId: string) {
  for (const key of AI_MODEL_KEYS) {
    const [existing] = await db.select().from(igAiModels)
      .where(and(eq(igAiModels.companyId, companyId), eq(igAiModels.modelKey, key))).limit(1);
    if (!existing) {
      await db.insert(igAiModels).values({
        companyId, modelKey: key, version: "1.0.0", status: "active",
        params: { description: MODEL_DESCRIPTIONS[key], reference_impl: "lib/igaming/domain.ts" },
        metrics: {},
      });
    }
  }
}

async function activeModel(companyId: string, key: AiModelKey) {
  const [m] = await db.select().from(igAiModels)
    .where(and(eq(igAiModels.companyId, companyId), eq(igAiModels.modelKey, key), eq(igAiModels.status, "active")))
    .orderBy(desc(igAiModels.createdAt)).limit(1);
  return m ?? null;
}

export interface ScoreResult {
  model_key: AiModelKey;
  model_version: string;
  score: number;
  features: Record<string, unknown>;
  explanations: Explanation[];
}

/** Scoring online de um jogador (todos os modelos ou um específico). */
export async function scorePlayer(
  companyId: string, actor: string, player: IgPlayerRow, onlyKey?: AiModelKey,
): Promise<ScoreResult[]> {
  await ensureAiModels(companyId);
  const { features } = await buildPlayerContext(companyId, player);
  const f: PlayerFeatures = features;
  const results: ScoreResult[] = [];

  const churn = churnModel(f);
  const ltv = ltvModel(f, churn.score);
  const anomaly = anomalyModel(f);
  const nba = nextBestAction(f, { churnRisk: churn.score, level: player.level, points: num(player.points) });
  const nbaScore = nba.offer_type === "cashback_retention" ? 0.85
    : nba.offer_type === "store_redemption_reminder" ? 0.7
    : nba.offer_type === "first_deposit_bonus" ? 0.65 : 0.4;

  const computed: Array<{ key: AiModelKey; score: number; explanations: Explanation[]; extra?: Record<string, unknown> }> = [
    { key: "churn", score: churn.score, explanations: churn.explanations },
    { key: "ltv", score: ltv.score, explanations: ltv.explanations },
    { key: "anomaly", score: anomaly.score, explanations: anomaly.explanations },
    {
      key: "next_best", score: nbaScore,
      explanations: [{ feature: "next_best_action", value: 0, contribution: nbaScore }],
      extra: { next_best: nba },
    },
  ];

  for (const c of computed) {
    if (onlyKey && c.key !== onlyKey) continue;
    const model = await activeModel(companyId, c.key);
    const version = model?.version ?? "1.0.0";
    const feats: Record<string, unknown> = { ...f, ...(c.extra ?? {}) };
    await db.insert(igPlayerScores).values({
      companyId, playerId: player.id, modelKey: c.key, modelVersion: version,
      score: c.score, features: feats, explanations: c.explanations,
    });
    results.push({ model_key: c.key, model_version: version, score: c.score, features: feats, explanations: c.explanations });
  }

  await db.update(igPlayers).set({
    churnRisk: churn.score,
    ltvPrediction: moneyStr(ltv.score),
    anomalyScore: anomaly.score,
    nextBestAction: nba.offer_type,
    updatedAt: new Date(),
  }).where(eq(igPlayers.id, player.id));

  await audit(companyId, actor, "ai.scored", "player", player.id, {
    models: results.map((r) => ({ model_key: r.model_key, score: r.score, version: r.model_version })),
  });
  return results;
}

/** Avalia AUC com rótulos conhecidos e grava em ig_ai_models.metrics. */
export async function evaluateModel(
  companyId: string, actor: string, modelKey: AiModelKey,
  examples: Array<{ score: number; label: 0 | 1 }>,
) {
  await ensureAiModels(companyId);
  const model = await activeModel(companyId, modelKey);
  const value = auc(examples);
  const metrics = {
    auc: value,
    n: examples.length,
    positives: examples.filter((e) => e.label === 1).length,
    evaluated_at: new Date().toISOString(),
    target_auc: 0.75,
    meets_target: value >= 0.75,
  };
  if (model) {
    await db.update(igAiModels).set({
      metrics: { ...((model.metrics ?? {}) as Record<string, unknown>), ...metrics },
      updatedAt: new Date(),
    }).where(eq(igAiModels.id, model.id));
  }
  await audit(companyId, actor, "ai.evaluated", "ai_model", model?.id ?? "", { model_key: modelKey, ...metrics });
  return { model_key: modelKey, model_version: model?.version ?? null, ...metrics };
}

/** Drift: média dos scores dos últimos 7d vs. janela anterior (30d). */
export async function driftReport(companyId: string, modelKey: AiModelKey) {
  const rows = await db.select().from(igPlayerScores)
    .where(and(eq(igPlayerScores.companyId, companyId), eq(igPlayerScores.modelKey, modelKey)))
    .orderBy(desc(igPlayerScores.createdAt)).limit(2000);
  const now = Date.now();
  const recent = rows.filter((r) => now - r.createdAt.getTime() <= 7 * 86400000).map((r) => r.score);
  const baseline = rows.filter((r) => {
    const age = now - r.createdAt.getTime();
    return age > 7 * 86400000 && age <= 37 * 86400000;
  }).map((r) => r.score);
  return { model_key: modelKey, samples_recent: recent.length, samples_baseline: baseline.length, ...driftCheck(recent, baseline) };
}
