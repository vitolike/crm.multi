import { describe, expect, it } from "vitest";
import {
  chooseEmailSender,
  senderCapacity,
  validateSenderLimits,
  type SenderPoolAccountState,
} from "../sender-pool-domain";

function account(partial: Partial<SenderPoolAccountState>): SenderPoolAccountState {
  return {
    id: "a",
    providerId: "smtp",
    label: "SMTP A",
    status: "connected",
    sendingEnabled: true,
    sendQuota: null,
    sendQuotaPeriod: "day",
    hourlyLimit: null,
    priority: 100,
    usedLastHour: 0,
    usedInQuotaPeriod: 0,
    ...partial,
  };
}

describe("senderCapacity", () => {
  it("conta ativa sem tetos é elegível e ilimitada", () => {
    const cap = senderCapacity(account({}));
    expect(cap.eligible).toBe(true);
    expect(cap.remaining).toBeNull();
  });

  it("limite por hora atingido tira da rotação", () => {
    const cap = senderCapacity(account({ hourlyLimit: 100, usedLastHour: 100 }));
    expect(cap.eligible).toBe(false);
    expect(cap.blockedReason).toBe("hourly_limit");
    expect(cap.hourlyRemaining).toBe(0);
  });

  it("cota do período atingida tira da rotação", () => {
    const cap = senderCapacity(account({ sendQuota: 3000, usedInQuotaPeriod: 3000 }));
    expect(cap.eligible).toBe(false);
    expect(cap.blockedReason).toBe("quota");
  });

  it("desativada ou não conectada não envia", () => {
    expect(senderCapacity(account({ sendingEnabled: false })).blockedReason).toBe("disabled");
    expect(senderCapacity(account({ status: "error" })).blockedReason).toBe("not_connected");
  });

  it("remaining é a menor folga entre hora e cota", () => {
    const cap = senderCapacity(
      account({ hourlyLimit: 100, usedLastHour: 90, sendQuota: 3000, usedInQuotaPeriod: 2995 }),
    );
    expect(cap.remaining).toBe(5);
  });
});

describe("chooseEmailSender", () => {
  it("distribui proporcionalmente ao limite por hora (500 × 100 ≈ 5:1)", () => {
    const accounts = [
      account({ id: "big", label: "SES", providerId: "amazon-ses", hourlyLimit: 500 }),
      account({ id: "small", label: "SMTP", hourlyLimit: 100 }),
    ];
    const batch = new Map<string, number>();
    for (let i = 0; i < 60; i++) {
      const chosen = chooseEmailSender(accounts, batch);
      expect(chosen).not.toBeNull();
      batch.set(chosen!.id, (batch.get(chosen!.id) ?? 0) + 1);
    }
    expect(batch.get("big")).toBe(50);
    expect(batch.get("small")).toBe(10);
  });

  it("alterna contas iguais (vários SMTPs com o mesmo limite)", () => {
    const accounts = [
      account({ id: "smtp1", hourlyLimit: 50 }),
      account({ id: "smtp2", hourlyLimit: 50 }),
      account({ id: "smtp3", hourlyLimit: 50 }),
    ];
    const batch = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const chosen = chooseEmailSender(accounts, batch)!;
      batch.set(chosen.id, (batch.get(chosen.id) ?? 0) + 1);
    }
    expect([...batch.values()]).toEqual([10, 10, 10]);
  });

  it("pula conta que bateu o limite e usa a próxima", () => {
    const accounts = [
      account({ id: "full", hourlyLimit: 10, usedLastHour: 10 }),
      account({ id: "free", hourlyLimit: 10, usedLastHour: 3 }),
    ];
    expect(chooseEmailSender(accounts)?.id).toBe("free");
  });

  it("retorna null quando todas estão no limite (entrega fica pendente)", () => {
    const accounts = [
      account({ id: "a", hourlyLimit: 10, usedLastHour: 10 }),
      account({ id: "b", sendQuota: 100, usedInQuotaPeriod: 100 }),
    ];
    expect(chooseEmailSender(accounts)).toBeNull();
  });

  it("respeita excludeIds (fallback não repete a conta que falhou)", () => {
    const accounts = [account({ id: "a" }), account({ id: "b" })];
    expect(chooseEmailSender(accounts, new Map(), new Set(["a"]))?.id).toBe("b");
  });

  it("uso prévio na hora conta na distribuição", () => {
    const accounts = [
      account({ id: "busy", hourlyLimit: 100, usedLastHour: 80 }),
      account({ id: "idle", hourlyLimit: 100, usedLastHour: 0 }),
    ];
    expect(chooseEmailSender(accounts)?.id).toBe("idle");
  });
});

describe("validateSenderLimits", () => {
  it("aceita vazio (ilimitado) e valores positivos", () => {
    expect(validateSenderLimits({ sendQuota: null, sendQuotaPeriod: "day", hourlyLimit: null })).toBeNull();
    expect(validateSenderLimits({ sendQuota: 3000, sendQuotaPeriod: "day", hourlyLimit: 200 })).toBeNull();
  });

  it("rejeita zero, negativo e fracionário", () => {
    expect(validateSenderLimits({ sendQuota: 0, sendQuotaPeriod: "day", hourlyLimit: null })).not.toBeNull();
    expect(validateSenderLimits({ sendQuota: null, sendQuotaPeriod: "day", hourlyLimit: -5 })).not.toBeNull();
    expect(validateSenderLimits({ sendQuota: 10.5, sendQuotaPeriod: "month", hourlyLimit: null })).not.toBeNull();
  });

  it("rejeita limite/hora maior que a cota diária", () => {
    expect(
      validateSenderLimits({ sendQuota: 100, sendQuotaPeriod: "day", hourlyLimit: 200 }),
    ).not.toBeNull();
    // Com cota mensal a mesma combinação é válida.
    expect(
      validateSenderLimits({ sendQuota: 100, sendQuotaPeriod: "month", hourlyLimit: 200 }),
    ).toBeNull();
  });
});
