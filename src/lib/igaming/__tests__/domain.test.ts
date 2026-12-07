import { describe, expect, it } from "vitest";
import {
  accumulatorMilestoneCrossed, anomalyModel, auc, bonusAmountForDeposit,
  chiSquare, churnModel, computeDelayUntil, deterministicRoll, deterministicVariant,
  driftCheck, dynamicBonusAmount, evalConditionTree, gameContribution, hourInTimezone,
  inQuietHours, levelForXp, ltvModel, nextBestAction, periodKey, renderTemplate,
  seededRng, tournamentCandidate, validateConditionTree, wageringProgress, weightedPick,
  type PlayerFeatures,
} from "../domain";
import { parseConditionTree } from "../validators";

const features = (over: Partial<PlayerFeatures> = {}): PlayerFeatures => ({
  days_since_last_bet: 2, days_since_last_deposit: 5, days_since_last_session: 1,
  bets_7d: 12, bets_30d: 40, deposits_30d: 3, deposit_sum_30d: 300, ggr_30d: 120,
  sessions_7d: 5, tenure_days: 90, avg_bet_amount: 20, std_bet_amount: 15,
  last_bet_amount: 25, bets_last_hour: 2, bet_count_total: 300, deposit_count_total: 10,
  ...over,
});

describe("condições (segmentos/regras/jornadas)", () => {
  const ctx = {
    country: "BR", level: 5, points: 750, tags: ["vip", "slots"],
    email: "ana@example.com", bets_7d_sum: 620, name: "Ana",
  };
  it("operadores =, !=, >, in, between, contains, regex, exists", () => {
    expect(evalConditionTree({ conditions: [{ field: "country", operator: "=", value: "BR" }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "country", operator: "!=", value: "US" }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "level", operator: ">=", value: 5 }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "country", operator: "in", value: ["BR", "PT"] }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "bets_7d_sum", operator: "between", value: [500, 1000] }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "bets_7d_sum", operator: "between", value: [1000, 2000] }] }, ctx)).toBe(false);
    expect(evalConditionTree({ conditions: [{ field: "name", operator: "contains", value: "An" }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "tags", operator: "contains", value: "vip" }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "email", operator: "matches_regex", value: "^[^@]+@example\\.com$" }] }, ctx)).toBe(true);
    expect(evalConditionTree({ conditions: [{ field: "missing", operator: "not_exists" }] }, ctx)).toBe(true);
  });

  it("AND/OR/NOT aninhado", () => {
    const tree = {
      op: "AND" as const,
      conditions: [
        { field: "level", operator: ">=", value: 3 },
        { op: "OR" as const, conditions: [
          { field: "country", operator: "==", value: "US" },
          { field: "points", operator: ">", value: 100 },
        ]},
      ],
    };
    expect(evalConditionTree(tree, ctx)).toBe(true);
    expect(evalConditionTree({ op: "NOT", conditions: [{ field: "country", operator: "==", value: "BR" }] }, ctx)).toBe(false);
  });

  it("valida árvore: operador inválido, campo privado, between sem par, regex quebrada", () => {
    expect(() => validateConditionTree({ conditions: [{ field: "x", operator: "xor" }] })).toThrow();
    expect(() => validateConditionTree({ conditions: [{ field: "_secret", operator: "==", value: 1 }] })).toThrow();
    expect(() => validateConditionTree({ conditions: [{ field: "x", operator: "between", value: [1] }] })).toThrow();
    expect(() => validateConditionTree({ conditions: [{ field: "x", operator: "matches_regex", value: "(" }] })).toThrow();
    expect(() => parseConditionTree({ conditions: [] })).not.toThrow();
  });
});

describe("períodos e acumuladores", () => {
  it("periodKey daily/weekly/seasonal/lifetime", () => {
    const d = new Date("2026-12-07T12:00:00Z");
    expect(periodKey("daily", d)).toBe("2026-12-07");
    expect(periodKey("weekly", d)).toMatch(/^\d{4}-W\d{2}$/);
    expect(periodKey("seasonal", d)).toBe("2026-Q4");
    expect(periodKey("lifetime", d)).toBe("all");
  });

  it("milestone: cruza múltiplo de 100 só no evento do cruzamento", () => {
    expect(accumulatorMilestoneCrossed(90, 100, 100)).toBe(true);
    expect(accumulatorMilestoneCrossed(100, 150, 100)).toBe(false);
    expect(accumulatorMilestoneCrossed(150, 210, 100)).toBe(true);
  });
});

describe("RNG/determinismo (minijogos, A/B, jackpot)", () => {
  it("seededRng é determinístico e varia com a seed", () => {
    const a = seededRng("seed-1"); const b = seededRng("seed-1"); const c = seededRng("seed-2");
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRng("seed-1")()).not.toBe(c());
  });

  it("weightedPick respeita pesos nos extremos", () => {
    const items = [{ k: "a", w: 90 }, { k: "b", w: 10 }];
    expect(weightedPick(items, (i) => i.w, 0.05)?.k).toBe("a");
    expect(weightedPick(items, (i) => i.w, 0.95)?.k).toBe("b");
  });

  it("distribuição simulada adere aos pesos (χ² pequeno)", () => {
    const rng = seededRng("chi2-test");
    const weights = [70, 20, 10];
    const keys = ["x", "y", "z"];
    const counts = [0, 0, 0];
    for (let i = 0; i < 9000; i++) {
      const pick = weightedPick(keys.map((k, idx) => ({ k, w: weights[idx] })), (x) => x.w, rng());
      counts[keys.indexOf(pick!.k)]++;
    }
    const { chi2, df } = chiSquare(counts, weights);
    expect(df).toBe(2);
    expect(chi2).toBeLessThan(20); // α≈0.001 p/ df=2: 13.8; folga p/ flake baixo
  });

  it("deterministicVariant: mesmo jogador cai sempre no mesmo braço; holdout respeitado", () => {
    const v1 = deterministicVariant("P-1", "journey-x", 50, 10);
    expect(deterministicVariant("P-1", "journey-x", 50, 10)).toEqual(v1);
    const makers = Array.from({ length: 200 }, (_, i) => deterministicVariant(`P-${i}`, "j", 50, 100));
    expect(makers.every((m) => m.variant === "holdout")).toBe(true);
  });

  it("deterministicRoll está em [0,1) e é estável", () => {
    expect(deterministicRoll("bet:1")).toBe(deterministicRoll("bet:1"));
    expect(deterministicRoll("bet:1")).toBeGreaterThanOrEqual(0);
    expect(deterministicRoll("bet:1")).toBeLessThan(1);
  });
});

describe("bônus/wagering", () => {
  it("contribuição por jogo limita o progresso", () => {
    expect(gameContribution("slots", { slots: 1, default: 0.1 })).toBe(1);
    expect(gameContribution("mesa", { slots: 1, default: 0.1 })).toBe(0.1);
    expect(wageringProgress(100, "mesa", { default: 0.1 })).toBe(10);
  });

  it("% de depósito com teto", () => {
    expect(bonusAmountForDeposit({ percent: 100, cap: 200 }, 500)).toBe(200);
    expect(bonusAmountForDeposit({ percent: 50 }, 500)).toBe(250);
    expect(bonusAmountForDeposit({ fixed_amount: 25 }, 500)).toBe(25);
  });

  it("dinâmico: churn alto aumenta, teto respeitado", () => {
    expect(dynamicBonusAmount(100, { churnRisk: 0.8 })).toBeGreaterThan(100);
    expect(dynamicBonusAmount(100, { churnRisk: 0.8, cap: 120 })).toBe(120);
  });
});

describe("níveis, delay, quiet hours, templates", () => {
  it("levelForXp escolhe o maior nível atingido", () => {
    const levels = [{ level: 1, xpRequired: 0 }, { level: 2, xpRequired: 100 }, { level: 3, xpRequired: 300 }];
    expect(levelForXp(50, levels)?.level).toBe(1);
    expect(levelForXp(300, levels)?.level).toBe(3);
  });

  it("delay fixo soma; until_time avança para o próximo horário; next_session estaciona", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    expect(computeDelayUntil({ hours: 2 }, now).resumeAt?.getTime()).toBe(now.getTime() + 7200000);
    const until = computeDelayUntil({ until_time: "12:30" }, now, "UTC");
    expect(until.resumeAt && until.resumeAt > now).toBe(true);
    expect(computeDelayUntil({ next_session: true }, now).waitForNextSession).toBe(true);
  });

  it("quiet hours 22h–8h e fuso", () => {
    expect(inQuietHours(23)).toBe(true);
    expect(inQuietHours(3)).toBe(true);
    expect(inQuietHours(12)).toBe(false);
    const h = hourInTimezone(new Date("2026-12-07T12:00:00Z"), "America/Sao_Paulo");
    expect(h.hour).toBe(9);
  });

  it("renderTemplate com variáveis aninhadas", () => {
    expect(renderTemplate("Olá {{player.name}}, nível {{level}}", { player: { name: "Ana" }, level: 3 }))
      .toBe("Olá Ana, nível 3");
  });
});

describe("IA (Módulo 5)", () => {
  it("jogador inativo+sem depósito => churn alto; ativo => baixo", () => {
    const dormant = churnModel(features({ days_since_last_bet: 25, days_since_last_deposit: 40, days_since_last_session: 20, bets_7d: 0, bets_30d: 2, sessions_7d: 0, deposits_30d: 0 }));
    const active = churnModel(features());
    expect(dormant.score).toBeGreaterThan(0.8);
    expect(active.score).toBeLessThan(0.3);
    expect(dormant.explanations.length).toBeGreaterThan(0);
    expect(Math.abs(dormant.explanations[0].contribution)).toBeGreaterThanOrEqual(Math.abs(dormant.explanations[4]?.contribution ?? 0));
  });

  it("LTV cai com churn; anomalia sobe com aposta fora do padrão", () => {
    expect(ltvModel(features(), 0.1).score).toBeGreaterThan(ltvModel(features(), 0.9).score);
    expect(anomalyModel(features({ last_bet_amount: 1000 })).score)
      .toBeGreaterThan(anomalyModel(features()).score);
  });

  it("next best action prioriza retenção para churn alto", () => {
    expect(nextBestAction(features(), { churnRisk: 0.85 }).offer_type).toBe("cashback_retention");
    expect(nextBestAction(features(), { churnRisk: 0.1, points: 600 }).offer_type).toBe("store_redemption_reminder");
  });

  it("AUC: separação perfeita = 1; drift detecta salto de média", () => {
    expect(auc([{ score: 0.9, label: 1 }, { score: 0.8, label: 1 }, { score: 0.1, label: 0 }, { score: 0.2, label: 0 }])).toBe(1);
    expect(auc([{ score: 0.5, label: 1 }, { score: 0.5, label: 0 }])).toBe(0.5);
    expect(driftCheck([0.9, 0.9], [0.3, 0.3]).drift).toBe(true);
    expect(driftCheck([0.31], [0.3]).drift).toBe(false);
  });
});

describe("torneios", () => {
  it("candidato por métrica: max vs sum", () => {
    expect(tournamentCandidate("max_bet", { stake: 50 })).toEqual({ value: 50, mode: "max" });
    expect(tournamentCandidate("max_multiplier", { multiplier: 12.5 })).toEqual({ value: 12.5, mode: "max" });
    expect(tournamentCandidate("rounds", {})).toEqual({ value: 1, mode: "sum" });
    expect(tournamentCandidate("points", { points: 7 })).toEqual({ value: 7, mode: "sum" });
  });
});
