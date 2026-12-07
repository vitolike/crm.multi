import { describe, expect, it } from "vitest";
import {
  ANOMALY_THRESHOLDS,
  auditHashPayload,
  canonicalJson,
  computeEventHash,
  detectAnomalies,
  diffAuditValues,
  humanizeAction,
  inferCategory,
  levelAtLeast,
  parseLogLevel,
  recordsToCsv,
  redactRecord,
  redactValue,
  summarizeChanges,
} from "../domain";

describe("níveis de log", () => {
  it("parseLogLevel aceita warning e ignora valores inválidos", () => {
    expect(parseLogLevel("warn")).toBe("warn");
    expect(parseLogLevel("warning")).toBe("warn");
    expect(parseLogLevel(" ERROR ")).toBe("error");
    expect(parseLogLevel("lixo", "debug")).toBe("debug");
    expect(parseLogLevel(undefined)).toBe("info");
    expect(parseLogLevel(null, "fatal")).toBe("fatal");
  });

  it("levelAtLeast respeita a ordem debug<info<warn<error<fatal", () => {
    expect(levelAtLeast("error", "warn")).toBe(true);
    expect(levelAtLeast("info", "warn")).toBe(false);
    expect(levelAtLeast("debug", "debug")).toBe(true);
    expect(levelAtLeast("fatal", "error")).toBe(true);
  });
});

describe("redação de segredos", () => {
  it("redige chaves sensíveis em qualquer profundidade", () => {
    const out = redactRecord({
      name: "Victor",
      password: "segredo",
      nested: { api_key: "abc", Authorization: "Bearer x", token_hash: "h", keep: 1 },
      list: [{ secret: "s" }, { ok: true }],
    });
    expect(out).toMatchObject({
      name: "Victor",
      nested: { keep: 1 },
      list: [{ secret: "[REDACTED]" }, { ok: true }],
    });
    expect(out?.password).toBe("[REDACTED]");
    expect((out?.nested as Record<string, unknown>).api_key).toBe("[REDACTED]");
    expect((out?.nested as Record<string, unknown>).Authorization).toBe("[REDACTED]");
    expect((out?.nested as Record<string, unknown>).token_hash).toBe("[REDACTED]");
    expect(((out?.list as Record<string, unknown>[])[0] as Record<string, unknown>).secret).toBe("[REDACTED]");
  });

  it("trunca textos longos e sobrevive a referências circulares", () => {
    const long = redactValue("x".repeat(5_000)) as string;
    expect(long.length).toBeLessThan(2_500);
    expect(long).toContain("truncado");

    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    const out = redactValue(circular) as Record<string, unknown>;
    expect(out.a).toBe(1);
    expect(out.self).toBe("[Circular]");
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it("redactRecord devolve null para ausentes/inválidos", () => {
    expect(redactRecord(null)).toBeNull();
    expect(redactRecord(undefined)).toBeNull();
    expect(redactValue(null)).toBeNull();
  });
});

describe("categorização e diff", () => {
  it("inferCategory deriva do prefixo da ação", () => {
    expect(inferCategory("auth.login")).toBe("auth");
    expect(inferCategory("users.updated")).toBe("users");
    expect(inferCategory("leads.deleted")).toBe("leads");
    expect(inferCategory("apps.rollback")).toBe("apps");
    expect(inferCategory("audit.exported")).toBe("audit");
    expect(inferCategory("outra.coisa")).toBe("outra");
    expect(humanizeAction("auth.login_failed")).toBe("auth login failed");
  });

  it("diffAuditValues lista apenas campos alterados (redigidos)", () => {
    const changes = diffAuditValues(
      { name: "A", role: "viewer", password: "x" },
      { name: "B", role: "viewer", password: "y" },
    );
    expect(changes.map((c) => c.field)).toEqual(["name", "password"]);
    expect(changes.find((c) => c.field === "password")?.after).toBe("[REDACTED]");
    expect(summarizeChanges(changes)).toBe("name, password");
    expect(diffAuditValues({ a: 1 }, { a: 1 })).toEqual([]);
    expect(summarizeChanges([])).toBe("sem alterações");
  });
});

describe("hash-chain", () => {
  const base = {
    actorType: "user",
    actorId: "u1",
    action: "leads.updated",
    entityType: "lead",
    entityId: "l1",
    summary: "Lead atualizado",
    before: { status: "novo" },
    after: { status: "ganho" },
    detail: { origem: "teste" },
    source: "ui",
  };

  it("canonicalJson ordena chaves recursivamente", () => {
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
    expect(canonicalJson(null)).toBe("null");
  });

  it("cadeia: hash do elo depende do prev_hash e detecta adulteração", () => {
    const p1 = auditHashPayload(base);
    const h1 = computeEventHash(null, p1);
    const p2 = auditHashPayload({ ...base, action: "leads.deleted", summary: "Lead removido" });
    const h2 = computeEventHash(h1, p2);

    // Recomputando a partir dos dados gravados, a cadeia confere.
    expect(computeEventHash(null, auditHashPayload(base))).toBe(h1);
    expect(computeEventHash(h1, p2)).toBe(h2);

    // Payload adulterado (ex.: summary reescrito) quebra o hash.
    const tampered = auditHashPayload({ ...base, summary: "Lead atualizado (editado)" });
    expect(computeEventHash(null, tampered)).not.toBe(h1);

    // Elo ligado ao prev errado também diverge.
    expect(computeEventHash("0".repeat(64), p2)).not.toBe(h2);
  });
});

describe("CSV", () => {
  it("escapa vírgulas, aspas e quebras de linha", () => {
    const csv = recordsToCsv([{ id: "1", action: 'a"b', summary: "x,y\nz" }], ["id", "action", "summary"]);
    expect(csv.split("\r\n")[0]).toBe("id,action,summary");
    expect(csv).toContain('"a""b"');
    expect(csv).toContain('"x,y\nz"');
  });
});

describe("detectAnomalies", () => {
  const clean = {
    failedLoginsByIp: [],
    failedLoginsByActor: [],
    deletionsLastHour: 0,
    exportsByActorLastHour: [],
    errorLogsLastHour: 0,
  };

  it("sem contadores não gera anomalias", () => {
    expect(detectAnomalies(clean)).toEqual([]);
  });

  it("dispara por IP, exclusões e erros nos limites configurados", () => {
    const anomalies = detectAnomalies({
      failedLoginsByIp: [{ key: "1.2.3.4", count: ANOMALY_THRESHOLDS.failedLoginsByIp }],
      failedLoginsByActor: [{ key: "a@b.com", count: ANOMALY_THRESHOLDS.failedLoginsByActor }],
      deletionsLastHour: ANOMALY_THRESHOLDS.deletionsPerHour,
      exportsByActorLastHour: [{ key: "a@b.com", count: ANOMALY_THRESHOLDS.exportsPerActorPerHour }],
      errorLogsLastHour: ANOMALY_THRESHOLDS.errorLogsPerHour,
    });
    expect(anomalies.map((a) => a.kind).sort()).toEqual([
      "deletions_burst",
      "error_logs_burst",
      "exports_burst",
      "failed_logins_actor",
      "failed_logins_ip",
    ]);
    expect(anomalies.find((a) => a.kind === "deletions_burst")?.severity).toBe("critical");
  });

  it("abaixo do limite não dispara", () => {
    expect(
      detectAnomalies({
        ...clean,
        failedLoginsByIp: [{ key: "9.9.9.9", count: ANOMALY_THRESHOLDS.failedLoginsByIp - 1 }],
        deletionsLastHour: ANOMALY_THRESHOLDS.deletionsPerHour - 1,
      }),
    ).toEqual([]);
  });
});
