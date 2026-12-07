import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getChannelConfigStatus,
  isTransientError,
  sendCampaignMessage,
  type ChannelSendInput,
} from "../campaign-providers";
import { validateProviderCredentials } from "../integrations/validate";
import { getProvider } from "../integrations/registry";
import type { ResolvedSender } from "../integrations/connections";

const SMS_ENV = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "TWILIO_MESSAGING_SERVICE_SID",
  "BREVO_API_KEY",
  "SMS_WEBHOOK_URL",
  "PUSHFY_API_TOKEN",
  "PUSHFY_TOKEN",
  "PUSHFY_SENDER",
  "PUSHFY_FROM",
] as const;

function clearSmsEnv() {
  for (const k of SMS_ENV) vi.stubEnv(k, "");
}

function mockFetch(handler: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    const status = r.status ?? 200;
    const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return {
      status,
      ok: status < 300,
      text: async () => text,
      json: async () => r.body,
    } as Response;
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const input: ChannelSendInput = { channel: "sms", recipient: "+55 11 99999-9999", body: "Seu código é 4823." };
const sender: ResolvedSender = {
  providerId: "pushfy",
  channel: "sms",
  config: { apiToken: "tok_pushfy_123", senderId: "MINHACIA" },
};

describe("Pushfy no catálogo", () => {
  it("registrado como SMS com token secreto obrigatório", () => {
    const p = getProvider("pushfy");
    expect(p?.channel).toBe("sms");
    const token = p?.fields.find((f) => f.key === "apiToken");
    expect(token?.secret).toBe(true);
    expect(token?.required).toBe(true);
    expect(p?.envKeys).toContain("PUSHFY_API_TOKEN");
  });
});

describe("envio Pushfy (POST /webapi)", () => {
  it("monta Bearer + corpo {token, messages} e aceita queued=1", async () => {
    const calls = mockFetch(() => ({ body: { accepted: 1, queued: 1 } }));
    const out = await sendCampaignMessage(input, sender);
    expect(out.ok).toBe(true);
    expect(out.provider).toBe("pushfy");

    expect(calls[0].url).toBe("https://portal.pushfy.com/webapi");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok_pushfy_123");

    const payload = JSON.parse(String(calls[0].init.body));
    expect(payload.token).toBe("tok_pushfy_123");
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].destinations).toEqual([{ to: "5511999999999" }]);
    expect(payload.messages[0].from).toBe("MINHACIA");
    expect(payload.messages[0].text).toBe("Seu código é 4823.");
    expect(payload.messages[0].ext_id).toMatch(/^crm-/);
    // Sem id do provedor na resposta, correlaciona pelo ext_id enviado.
    expect(out.providerMessageId).toBe(payload.messages[0].ext_id);
  });

  it("sem remetente, omite o campo from", async () => {
    const calls = mockFetch(() => ({ body: { accepted: 1, queued: 1 } }));
    const out = await sendCampaignMessage(input, { ...sender, config: { apiToken: "tok" } });
    expect(out.ok).toBe(true);
    const payload = JSON.parse(String(calls[0].init.body));
    expect("from" in payload.messages[0]).toBe(false);
  });

  it("accepted=0 (numero ignorado) falha sem ser transitório", async () => {
    mockFetch(() => ({ body: { accepted: 0, queued: 0 } }));
    const out = await sendCampaignMessage(input, sender);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("accepted=0");
    expect(isTransientError(out.error)).toBe(false);
  });

  it("HTTP 400 com {error} do provedor não é transitório; 503 é", async () => {
    mockFetch(() => ({ status: 400, body: { error: "Invalid recipient number." } }));
    const bad = await sendCampaignMessage(input, sender);
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("HTTP 400");
    expect(bad.error).toContain("Invalid recipient number.");
    expect(isTransientError(bad.error)).toBe(false);

    mockFetch(() => ({ status: 503, body: { error: "down" } }));
    const down = await sendCampaignMessage(input, sender);
    expect(down.ok).toBe(false);
    expect(isTransientError(down.error)).toBe(true);
  });

  it("legado via .env: PUSHFY_API_TOKEN envia sem sender resolvido", async () => {
    clearSmsEnv();
    vi.stubEnv("PUSHFY_API_TOKEN", "tok_env");
    vi.stubEnv("PUSHFY_SENDER", "ENVCO");
    const calls = mockFetch(() => ({ body: { accepted: 1, queued: 1 } }));
    const out = await sendCampaignMessage(input);
    expect(out.ok).toBe(true);
    expect(out.provider).toBe("pushfy");
    const payload = JSON.parse(String(calls[0].init.body));
    expect(payload.token).toBe("tok_env");
    expect(payload.messages[0].from).toBe("ENVCO");
  });

  it("status de canal: PUSHFY_TOKEN marca SMS como configurado (real)", () => {
    clearSmsEnv();
    vi.stubEnv("PUSHFY_TOKEN", "tok_alias");
    const sms = getChannelConfigStatus().find((c) => c.channel === "sms");
    expect(sms?.configured).toBe(true);
    expect(sms?.mode).toBe("real");
  });
});

describe("validação Pushfy (GET /balance)", () => {
  it("200 com saldo SMS -> ok e mostra o saldo", async () => {
    const calls = mockFetch(() => ({ body: { saldo: "637.782", channels: { sms: 637782 } } }));
    const r = await validateProviderCredentials("pushfy", { apiToken: "tok_pushfy_123" });
    expect(r.ok).toBe(true);
    expect(r.message).toContain("637782");
    expect(calls[0].url).toBe("https://portal.pushfy.com/balance");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok_pushfy_123");
  });

  it("401 -> rejeita com a mensagem do provedor", async () => {
    mockFetch(() => ({ status: 401, body: { error: "Invalid authentication." } }));
    const r = await validateProviderCredentials("pushfy", { apiToken: "invalido" });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Invalid authentication.");
  });

  it("sem token -> erro local, sem chamar a API", async () => {
    const calls = mockFetch(() => ({ body: {} }));
    const r = await validateProviderCredentials("pushfy", {});
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
