import { describe, expect, it } from "vitest";
import {
  MQL_THRESHOLD, abTest, attributeRevenue, bm25Like, cosine, embed, evalCondition,
  evalSegment, hybridScore, inQuietHours, pickAgent, redactPii, renderTemplateVars,
  roi, scoreLead, sentimentOf, slaDue, validateCondition,
} from "../domain";

describe("SLA (M1)", () => {
  const now = new Date("2026-01-01T10:00:00Z");
  it("due por prioridade", () => {
    const { firstResponseDue, resolutionDue } = slaDue("high", now);
    expect(firstResponseDue).toEqual(new Date("2026-01-01T11:00:00Z"));
    expect(resolutionDue).toEqual(new Date("2026-01-01T18:00:00Z"));
  });
  it("enterprise reduz à metade", () => {
    const { resolutionDue } = slaDue("normal", now, "enterprise");
    expect(resolutionDue).toEqual(new Date("2026-01-01T22:00:00Z"));
  });
  it("prioridade desconhecida cai para normal", () => {
    expect(slaDue("xyz", now).resolutionDue).toEqual(slaDue("normal", now).resolutionDue);
  });
});

describe("DSL de roteamento (M3)", () => {
  const ctx = { channel: "email", priority: "high", customer: { plan: "enterprise" } };
  it("avalia AND com campo aninhado", () => {
    expect(evalCondition("channel == 'email' AND priority == 'high' AND customer.plan == 'enterprise'", ctx)).toBe(true);
  });
  it("avalia OR/NOT/parênteses", () => {
    expect(evalCondition("NOT (channel == 'phone' OR priority == 'low')", ctx)).toBe(true);
    expect(evalCondition("channel == 'phone' OR priority == 'high'", ctx)).toBe(true);
  });
  it("operadores numéricos", () => {
    expect(evalCondition("score >= 50", { score: 82 })).toBe(true);
    expect(evalCondition("score < 50", { score: 82 })).toBe(false);
  });
  it("rejeita regra inválida/perigosa", () => {
    expect(() => validateCondition("channel === 'email'")).toThrow();
    expect(() => validateCondition("channel == 'email'; DROP")).toThrow();
    expect(() => validateCondition("__proto__ == 'x'")).toThrow();
    expect(() => validateCondition("customer._secret == 'x'")).toThrow();
    expect(() => validateCondition("channel ==")).toThrow();
    expect(() => evalCondition("foo(1) == 2", {})).toThrow();
  });
});

describe("busca híbrida (M2/M4)", () => {
  it("embed determinístico e cosseno", () => {
    const a = embed("como redefinir minha senha");
    expect(a).toEqual(embed("como redefinir minha senha"));
    expect(cosine(a, embed("redefinir senha passo a passo"))).toBeGreaterThan(cosine(a, embed("receita de bolo de cenoura")));
  });
  it("BM25-like favorece o termo presente", () => {
    expect(bm25Like("senha", "como trocar sua senha aqui")).toBeGreaterThan(bm25Like("senha", "histórico de faturas mensais"));
  });
  it("top-1 relevante no conjunto sintético", () => {
    const q = "não consigo fazer login, senha inválida";
    const qv = embed(q);
    const docs = [
      { title: "Recuperar senha", body: "redefinir senha login inválida passo a passo" },
      { title: "Faturas", body: "segunda via de fatura boleto mensal" },
      { title: "Troca de endereço", body: "atualizar endereço cadastral" },
    ];
    const ranked = docs.map((d) => ({ d, s: hybridScore(q, qv, d.title, d.body) })).sort((a, b) => b.s - a.s);
    expect(ranked[0].d.title).toBe("Recuperar senha");
  });
});

describe("PII (M4)", () => {
  it("redige CPF, e-mail e telefone", () => {
    const out = redactPii("CPF 529.982.247-25, email ana@exemplo.com, tel +55 11 99999-0001");
    expect(out).not.toContain("529.982.247-25");
    expect(out).not.toContain("ana@exemplo.com");
    expect(out).toContain("[CPF]");
  });
});

describe("lead scoring (M5) — 15+ cenários", () => {
  const rules = [
    { condition: { cargo: "diretor" }, points: 10 },
    { condition: { plan: "enterprise" }, points: 20 },
  ];
  const scenarios: Array<[Record<string, unknown>, Array<{ type: string }>, number]> = [
    [{}, [], 0],
    [{ cargo: "diretor" }, [], 10],
    [{ cargo: "analista" }, [], 0],
    [{ plan: "enterprise" }, [], 20],
    [{ cargo: "diretor", plan: "enterprise" }, [], 30],
    [{}, [{ type: "email_open" }], 2],
    [{}, [{ type: "email_click" }], 5],
    [{}, [{ type: "pricing_visit" }], 15],
    [{}, [{ type: "page_view" }], 1],
    [{}, [{ type: "purchase" }], 20],
    [{}, [{ type: "desconhecido" }], 0],
    [{ cargo: "diretor" }, [{ type: "email_click" }, { type: "pricing_visit" }], 30],
    [{ plan: "enterprise" }, [{ type: "purchase" }], 40],
    [{}, [{ type: "email_open" }, { type: "email_open" }, { type: "email_click" }], 9],
    [{ cargo: "diretor", plan: "enterprise" }, [{ type: "pricing_visit" }, { type: "purchase" }], 65],
    [{}, [], 0],
  ];
  it.each(scenarios)("score %o %o = %i", (attrs, events, expected) => {
    expect(scoreLead(attrs, rules, events)).toBe(expected);
  });
  it("limiar MQL", () => {
    expect(scoreLead({ cargo: "diretor", plan: "enterprise" }, rules, [{ type: "pricing_visit" }, { type: "purchase" }])).toBeGreaterThanOrEqual(MQL_THRESHOLD);
  });
});

describe("segmentos (M6)", () => {
  const def = {
    op: "AND" as const,
    conditions: [
      { field: "plan", operator: "==", value: "enterprise" },
      { field: "score", operator: ">=", value: 50 },
      { field: "open_tickets", operator: "==", value: 0 },
    ],
  };
  it("enterprise engajado sem ticket aberto", () => {
    expect(evalSegment(def, { plan: "enterprise", score: 80, open_tickets: 0 })).toBe(true);
    expect(evalSegment(def, { plan: "enterprise", score: 80, open_tickets: 1 })).toBe(false);
    expect(evalSegment(def, { plan: "free", score: 80, open_tickets: 0 })).toBe(false);
  });
  it("OR/NOT/exists/in/contains", () => {
    expect(evalSegment({ op: "OR", conditions: [{ field: "plan", operator: "==", value: "free" }, { field: "score", operator: ">", value: 10 }] }, { plan: "x", score: 20 })).toBe(true);
    expect(evalSegment({ op: "AND", conditions: [{ field: "email", operator: "exists" }] }, { email: "a@b.com" })).toBe(true);
    expect(evalSegment({ op: "AND", conditions: [{ field: "status", operator: "in", value: ["novo", "contato"] }] }, { status: "contato" })).toBe(true);
    expect(evalSegment({ op: "AND", conditions: [{ field: "name", operator: "contains", value: "Ana" }] }, { name: "Ana Souza" })).toBe(true);
  });
});

describe("atribuição/ROI e A/B (M7)", () => {
  it("ROI confere com cálculo manual", () => {
    expect(roi(1500, 500)).toBe(1000);
  });
  it("last-touch atribui a conversão inteira", () => {
    const by = attributeRevenue([
      { type: "touch", campaign: "A", contact_id: "c1", ts: 1 },
      { type: "touch", campaign: "B", contact_id: "c1", ts: 2 },
      { type: "conversion", contact_id: "c1", revenue: 300 },
    ], "last");
    expect(by).toEqual({ B: 300 });
  });
  it("linear divide entre touches", () => {
    const by = attributeRevenue([
      { type: "touch", campaign: "A", contact_id: "c1", ts: 1 },
      { type: "touch", campaign: "B", contact_id: "c1", ts: 2 },
      { type: "conversion", contact_id: "c1", revenue: 300 },
    ], "linear");
    expect(by).toEqual({ A: 150, B: 150 });
  });
  it("detecta vencedor com diferença de 10%", () => {
    const r = abTest(1000, 100, 1000, 200);
    expect(r.winner).toBe("B");
    expect(r.significant).toBe(true);
    expect(r.pValue).toBeLessThan(0.05);
  });
  it("sem diferença não é significativo", () => {
    const r = abTest(1000, 100, 1000, 105);
    expect(r.significant).toBe(false);
  });
});

describe("utilidades", () => {
  it("quiet hours", () => {
    expect(inQuietHours(23)).toBe(true);
    expect(inQuietHours(7)).toBe(true);
    expect(inQuietHours(12)).toBe(false);
  });
  it("renderiza variáveis do template", () => {
    expect(renderTemplateVars("Olá {{contact.first_name}}!", { name: "Ana Souza", email: "a@b.com" })).toBe("Olá Ana!");
  });
  it("sentimento", () => {
    expect(sentimentOf("ótimo atendimento, obrigado")).toBeGreaterThan(0);
    expect(sentimentOf("erro péssimo, problema")).toBeLessThan(0);
    expect(sentimentOf("")).toBe(0);
  });
  it("pickAgent least_busy respeita capacidade", () => {
    const picked = pickAgent("least_busy", [
      { userId: "a", capacity: 1, openCount: 1 },
      { userId: "b", capacity: 5, openCount: 0 },
    ], {});
    expect(picked).toBe("b");
  });
  it("pickAgent skill_based prioriza skill", () => {
    const picked = pickAgent("skill_based", [
      { userId: "geral", capacity: 5, openCount: 0, skills: ["suporte"] },
      { userId: "billing", capacity: 5, openCount: 3, skills: ["faturamento"] },
    ], { tags: ["faturamento"] });
    expect(picked).toBe("billing");
  });
});
