import { describe, expect, it } from "vitest";
import {
  computeActivityScore, isListMetric, LIST_METRICS, parseTopActiveParams,
} from "../lists";

describe("módulo Listas — catálogo de métricas", () => {
  it("expõe as 7 métricas com def completa", () => {
    expect(Object.keys(LIST_METRICS).sort()).toEqual([
      "apostado_total_brl", "depositos_qtd", "depositos_total_brl", "jogadas_qtd",
      "score_geral", "ultima_jogada", "ultimo_deposito",
    ]);
    for (const def of Object.values(LIST_METRICS)) {
      expect(def.key).toBeTruthy();
      expect(def.label).toBeTruthy();
      expect(["numeric", "brl", "datetime", "score"]).toContain(def.unit);
      expect(typeof def.recency).toBe("boolean");
    }
    expect(LIST_METRICS.ultima_jogada.recency).toBe(true);
    expect(LIST_METRICS.ultimo_deposito.recency).toBe(true);
    expect(LIST_METRICS.score_geral.recency).toBe(false);
  });

  it("isListMetric só aceita chaves do catálogo", () => {
    expect(isListMetric("score_geral")).toBe(true);
    expect(isListMetric("depositos_qtd")).toBe(true);
    expect(isListMetric("depositos")).toBe(false);
    expect(isListMetric(42)).toBe(false);
    expect(isListMetric(null)).toBe(false);
  });
});

describe("computeActivityScore (espelho do score_geral)", () => {
  it("zero movimentação → 0", () => {
    expect(computeActivityScore({})).toBe(0);
    expect(computeActivityScore({ depositos: 0, jogadas: 0, totalDepositadoBrl: 0, totalApostadoBrl: 0 })).toBe(0);
  });

  it("é monotônico em cada dimensão", () => {
    const base = { depositos: 5, jogadas: 10, totalDepositadoBrl: 500, totalApostadoBrl: 1000 };
    const s0 = computeActivityScore(base);
    expect(computeActivityScore({ ...base, depositos: 50 })).toBeGreaterThan(s0);
    expect(computeActivityScore({ ...base, jogadas: 100 })).toBeGreaterThan(s0);
    expect(computeActivityScore({ ...base, totalDepositadoBrl: 5000 })).toBeGreaterThan(s0);
    expect(computeActivityScore({ ...base, totalApostadoBrl: 10000 })).toBeGreaterThan(s0);
  });

  it("valores negativos não quebram (clamp em 0)", () => {
    expect(computeActivityScore({ depositos: -5, jogadas: -1 })).toBe(0);
  });

  it("espelha a fórmula documentada (log blend com pesos 2/1/2/1)", () => {
    const v = { depositos: 10, jogadas: 20, totalDepositadoBrl: 300, totalApostadoBrl: 400 };
    const expected = Math.round((
      Math.log(11) * 2 + Math.log(21) + Math.log(4) * 2 + Math.log(5)
    ) * 100) / 100;
    expect(computeActivityScore(v)).toBe(expected);
  });
});

describe("parseTopActiveParams", () => {
  it("defaults: score_geral, limit 50, offset 0, sem filtros", () => {
    const p = parseTopActiveParams({});
    expect(p).toMatchObject({
      metric: "score_geral", windowDays: null, nicheId: null, status: null,
      faixa: null, q: null, limit: 50, offset: 0,
    });
  });

  it("métrica inválida → 422", () => {
    expect(() => parseTopActiveParams({ metric: "lucro" })).toThrow(/Métrica inválida/);
  });

  it("janela só vale para métricas de recência", () => {
    expect(parseTopActiveParams({ metric: "ultima_jogada", window_days: "30" }).windowDays).toBe(30);
    expect(parseTopActiveParams({ metric: "depositos_qtd", window_days: "30" }).windowDays).toBeNull();
  });

  it("janela fora de 1..3650 → 422", () => {
    expect(() => parseTopActiveParams({ metric: "ultima_jogada", window_days: "0" })).toThrow(/window_days/);
    expect(() => parseTopActiveParams({ metric: "ultima_jogada", window_days: "3651" })).toThrow(/window_days/);
  });

  it("limit clampado em 1..200 e offset em 0..100000", () => {
    expect(parseTopActiveParams({ limit: "5000" }).limit).toBe(200);
    expect(parseTopActiveParams({ limit: "-3" }).limit).toBe(1);
    expect(parseTopActiveParams({ offset: "-10" }).offset).toBe(0);
    expect(parseTopActiveParams({ offset: "999999" }).offset).toBe(100000);
  });

  it("niche_id precisa ser UUID", () => {
    expect(() => parseTopActiveParams({ niche_id: "abc" })).toThrow(/niche_id/);
    expect(parseTopActiveParams({ niche_id: "550e8400-e29b-41d4-a716-446655440000" }).nicheId)
      .toBe("550e8400-e29b-41d4-a716-446655440000");
  });

  it("q é trimado e limitado", () => {
    expect(parseTopActiveParams({ q: "  ana " }).q).toBe("ana");
    expect(parseTopActiveParams({ q: "x".repeat(300) }).q).toHaveLength(100);
  });
});