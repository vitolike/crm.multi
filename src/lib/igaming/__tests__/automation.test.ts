import { describe, expect, it } from "vitest";
import {
  abVariantMetrics, computeRfm, getBlueprint, journeyCooldownActive,
  JOURNEY_BLUEPRINTS, normalCdf, parseSegmentImportCsv, parseWaitTimeout,
  pickAbWinner, rfmClusterOf, trackEmailBody, twoProportionZ, validateBlueprint,
} from "../automation";

describe("RFM (segmentação 2.2.4)", () => {
  it("scores 1–5 por limiares documentados", () => {
    const r = computeRfm({ daysSinceLastActivity: 0, activityCount: 12, monetary: 2500 });
    expect(r).toMatchObject({ r: 5, f: 5, m: 5, score: "555", cluster: "champions" });
    const mid = computeRfm({ daysSinceLastActivity: 5, activityCount: 4, monetary: 150 });
    expect(mid).toMatchObject({ r: 3, f: 3, m: 3, score: "333", cluster: "loyal" });
  });

  it("clusters: champions / loyal / potential / at_risk / hibernating / new", () => {
    expect(rfmClusterOf(5, 5, 5, false)).toBe("champions");
    expect(rfmClusterOf(3, 3, 3, false)).toBe("loyal");
    expect(rfmClusterOf(5, 1, 2, false)).toBe("potential"); // recente, pouco envolvido
    expect(rfmClusterOf(1, 4, 4, false)).toBe("at_risk"); // era frequente/valioso, sumiu
    expect(rfmClusterOf(1, 1, 1, false)).toBe("hibernating");
    expect(rfmClusterOf(1, 1, 1, true)).toBe("new"); // nunca ativo
  });

  it("inativo total (999 dias, já teve atividade) cai em hibernating; nunca ativo = new", () => {
    const r = computeRfm({ daysSinceLastActivity: 999, activityCount: 0, monetary: 0, neverActive: false });
    expect(r.cluster).toBe("hibernating");
    expect(r.score).toBe("111");
    expect(computeRfm({ daysSinceLastActivity: 999, activityCount: 0, monetary: 0 }).cluster).toBe("new");
  });
});

describe("wait_for_event timeout + cool-down", () => {
  it("parseWaitTimeout: segundos/minutos/horas/dias ou timeout_at", () => {
    expect(parseWaitTimeout({ timeout_hours: 24 })).toBe(24 * 3600000);
    expect(parseWaitTimeout({ timeout_minutes: 90 })).toBe(90 * 60000);
    expect(parseWaitTimeout({ timeout_days: 2 })).toBe(2 * 86400000);
    expect(parseWaitTimeout({ timeout_seconds: 30, timeout_minutes: 1 })).toBe(90000);
    expect(parseWaitTimeout({})).toBeNull();
    const at = new Date(Date.now() + 3600000).toISOString();
    expect(parseWaitTimeout({ timeout_at: at })).toBe(Date.parse(at));
  });

  it("journeyCooldownActive bloqueia reentrada dentro da janela", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const recent = new Date(now.getTime() - 5 * 3600000);
    const old = new Date(now.getTime() - 30 * 3600000);
    expect(journeyCooldownActive(recent, 24, now)).toBe(true);
    expect(journeyCooldownActive(old, 24, now)).toBe(false);
    expect(journeyCooldownActive(null, 24, now)).toBe(false);
    expect(journeyCooldownActive(recent, 0, now)).toBe(false);
  });
});

describe("blueprints de jornada (2.7)", () => {
  it("expõe os 4 pilares e validam estruturalmente", () => {
    const keys = JOURNEY_BLUEPRINTS.map((b) => b.key).sort();
    expect(keys).toEqual(["engagement", "onboarding", "reactivation", "retention"]);
    for (const bp of JOURNEY_BLUEPRINTS) {
      expect(validateBlueprint(bp.definition), `blueprint ${bp.key}`).toEqual([]);
      expect(getBlueprint(bp.key)).not.toBeNull();
    }
  });

  it("onboarding tem wait_for_event com timeout e ramos evento/timeout", () => {
    const bp = getBlueprint("onboarding")!;
    const wait = bp.definition.nodes.find((n) => n.id === "wait_ftd");
    expect(wait?.type).toBe("wait_for_event");
    expect(wait?.config?.timeout_hours).toBe(24);
    expect(wait?.next).toBe("thanks");
    expect((wait?.config as Record<string, unknown>)?.next_timeout).toBe("reminder");
  });

  it("detecta aresta quebrada e id duplicado", () => {
    const errors = validateBlueprint({
      nodes: [
        { id: "a", type: "trigger", config: {}, next: "nao-existe" },
        { id: "a", type: "end", config: {} },
      ],
    });
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe("A/B: métricas, uplift e decisão", () => {
  it("abVariantMetrics calcula open_rate/ctr/conv_rate", () => {
    const m = abVariantMetrics({ variant: "A", runs: 200, sent: 180, opened: 90, clicked: 45, converted: 20 });
    expect(m.open_rate).toBe(0.5);
    expect(m.ctr).toBe(0.25);
    expect(m.conv_rate).toBe(0.1);
  });

  it("teste z: diferenças claras são significativas; iguais não", () => {
    const sig = twoProportionZ(40, 200, 10, 200);
    expect(sig.p).toBeLessThan(0.05);
    const ns = twoProportionZ(20, 200, 20, 200);
    expect(ns.z).toBe(0);
    expect(ns.p).toBe(1);
    expect(normalCdf(0)).toBeCloseTo(0.5, 3);
  });

  it("pickAbWinner: sem amostra mínima não decide", () => {
    const d = pickAbWinner({
      variants: [
        abVariantMetrics({ variant: "A", runs: 10, sent: 10, opened: 5, clicked: 2, converted: 1 }),
        abVariantMetrics({ variant: "B", runs: 10, sent: 10, opened: 8, clicked: 4, converted: 3 }),
        abVariantMetrics({ variant: "holdout", runs: 10, sent: 0, opened: 0, clicked: 0, converted: 0 }),
      ],
      minSample: 100,
    });
    expect(d.winner).toBeNull();
    expect(d.reason).toContain("amostra");
  });

  it("pickAbWinner: escolhe a melhor variante e mede uplift vs controle", () => {
    const d = pickAbWinner({
      variants: [
        abVariantMetrics({ variant: "A", runs: 500, sent: 480, opened: 120, clicked: 40, converted: 30 }),
        abVariantMetrics({ variant: "B", runs: 500, sent: 480, opened: 240, clicked: 120, converted: 90 }),
        abVariantMetrics({ variant: "holdout", runs: 100, sent: 0, opened: 0, clicked: 0, converted: 5 }),
      ],
      minSample: 100,
      metric: "conv_rate",
    });
    expect(d.winner).toBe("B");
    expect(d.significant).toBe(true);
    expect(d.uplift).toBeCloseTo(0.13, 2); // 0.18 - 0.05
  });

  it("percentB extremo do split determinístico (winner auto-enviado)", async () => {
    const { deterministicVariant } = await import("../domain");
    expect(deterministicVariant("p1", "j1", 100, 0).variant).toBe("B");
    expect(deterministicVariant("p1", "j1", 0, 0).variant).toBe("A");
    expect(deterministicVariant("p1", "j1", 50, 100).variant).toBe("holdout");
  });
});

describe("importação CSV de segmento (2.2.5)", () => {
  it("parseia com colunas de id alternativas e extras por usuário", () => {
    const csv = [
      "user_id,promo_code,bonus_pct",
      "usr_1,ABC10,10",
      "usr_2,ABC20,20",
    ].join("\n");
    const r = parseSegmentImportCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ externalPlayerId: "usr_1", extras: { promo_code: "ABC10", bonus_pct: "10" } });
  });

  it("delimitadores ; e tab + BOM + aspas", () => {
    const csv = "\uFEFFplayer_id;nota\n\"usr 1\";\"oi tudo bem\"\nusr_2;ok";
    const r = parseSegmentImportCsv(csv, {});
    expect(r.errors).toEqual([]);
    expect(r.rows[0].externalPlayerId).toBe("usr 1");
    expect(r.rows[0].extras.nota).toBe("oi tudo bem");
  });

  it("erros por linha não derrubam o parse; cabeçalho sem id reprova tudo", () => {
    const r = parseSegmentImportCsv("user_id,x\nusr_3,1\n,2\nusr_4,2");
    expect(r.rows).toHaveLength(2);
    expect(r.errors).toHaveLength(1); // linha ",2" tem id vazio
    const bad = parseSegmentImportCsv("nome,email\nAna,a@b.com");
    expect(bad.rows).toHaveLength(0);
    expect(bad.errors[0].message).toContain("coluna de id");
  });

  it("maxRows trunca com flag", () => {
    const lines = ["user_id"];
    for (let i = 0; i < 20; i++) lines.push(`usr_${i}`);
    const r = parseSegmentImportCsv(lines.join("\n"), { maxRows: 5 });
    expect(r.rows).toHaveLength(5);
    expect(r.truncated).toBe(true);
  });
});

describe("tracking de e-mail (pixel + link wrapping)", () => {
  const base = "https://crm.example.com";
  const msg = "abc-123";

  it(" envelopa hrefs e anexa pixel uma vez", () => {
    const html = `<p><a href="https://cas.example.com/claim?x=1">pegar</a> e <a href="http://outro.br">b</a></p>`;
    const out = trackEmailBody(html, msg, base);
    expect(out).toContain(`href="${base}/api/v1/igaming/track/${msg}/click?to=${encodeURIComponent("https://cas.example.com/claim?x=1")}"`);
    expect(out).toContain(`/api/v1/igaming/track/${msg}/open`);
    expect(trackEmailBody(out, msg, base)).toBe(out); // idempotente
  });

  it("texto puro não é alterado", () => {
    expect(trackEmailBody("Olá, deposite hoje!", msg, base)).toBe("Olá, deposite hoje!");
  });
});