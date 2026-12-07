import { afterEach, describe, expect, it, vi } from "vitest";
import { callAiProvider, envAiConfig, type AiResolvedConfig } from "../ai-providers";

const ALL_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "BAIDU_ERNIE_API_KEY", "BAIDU_ERNIE_SECRET_KEY", "AI_PROVIDER"] as const;

function clearAiEnv() {
  for (const k of ALL_KEYS) vi.stubEnv(k, "");
}

function mockFetch(handler: (url: string, init: RequestInit) => { status?: number; body: Record<string, unknown> }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, json: async () => r.body };
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("envAiConfig (resolução via .env)", () => {
  it("sem nenhuma chave -> null", () => {
    clearAiEnv();
    expect(envAiConfig()).toBeNull();
  });

  it("usa a primeira chave na ordem do catálogo (OpenAI primeiro)", () => {
    clearAiEnv();
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("XAI_API_KEY", "xai-test");
    const cfg = envAiConfig();
    expect(cfg?.providerId).toBe("openai");
    expect(cfg?.model).toBe("gpt-4o-mini");
  });

  it("AI_PROVIDER=claude força Anthropic mesmo com OpenAI presente", () => {
    clearAiEnv();
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    vi.stubEnv("AI_PROVIDER", "claude");
    expect(envAiConfig()?.providerId).toBe("anthropic");
  });

  it("AI_PROVIDER=grok usa XAI_API_KEY com modelo customizado do env", () => {
    clearAiEnv();
    vi.stubEnv("XAI_API_KEY", "xai-test");
    vi.stubEnv("XAI_MODEL", "grok-3-mini");
    vi.stubEnv("AI_PROVIDER", "grok");
    const cfg = envAiConfig();
    expect(cfg?.providerId).toBe("xai");
    expect(cfg?.model).toBe("grok-3-mini");
  });

  it("ERNIE exige API Key + Secret Key", () => {
    clearAiEnv();
    vi.stubEnv("BAIDU_ERNIE_API_KEY", "ak-test");
    expect(envAiConfig()).toBeNull();
    vi.stubEnv("BAIDU_ERNIE_SECRET_KEY", "sk-test");
    const cfg = envAiConfig();
    expect(cfg?.providerId).toBe("baidu-ernie");
    expect(cfg?.secretKey).toBe("sk-test");
  });
});

describe("callAiProvider", () => {
  const msgs = [{ role: "user", content: "olá" }];

  it("OpenAI-compatible: OpenRouter monta URL, Bearer e lê choices", async () => {
    const calls = mockFetch(() => ({ body: { choices: [{ message: { content: " resposta OR " } }] } }));
    const cfg: AiResolvedConfig = { providerId: "openrouter", apiKey: "sk-or-x", model: "anthropic/claude-sonnet-4.5" };
    const out = await callAiProvider(cfg, msgs);
    expect(out).toBe("resposta OR");
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-or-x");
    expect(JSON.parse(String(calls[0].init.body)).model).toBe("anthropic/claude-sonnet-4.5");
  });

  it("xAI usa base api.x.ai compatível", async () => {
    const calls = mockFetch(() => ({ body: { choices: [{ message: { content: "grok aqui" } }] } }));
    const out = await callAiProvider({ providerId: "xai", apiKey: "xai-k", model: "grok-4" }, msgs);
    expect(out).toBe("grok aqui");
    expect(calls[0].url).toContain("api.x.ai/v1/chat/completions");
  });

  it("Anthropic: extrai system, usa x-api-key e junta textos", async () => {
    const calls = mockFetch(() => ({
      body: { content: [{ type: "text", text: "parte1 " }, { type: "thinking", text: "ignora" }, { type: "text", text: "parte2" }] },
    }));
    const out = await callAiProvider({ providerId: "anthropic", apiKey: "sk-ant-k", model: "claude-sonnet-4-5" }, [
      { role: "system", content: "seja breve" },
      { role: "user", content: "oi" },
    ]);
    expect(out).toBe("parte1 parte2");
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-k");
    const body = JSON.parse(String(calls[0].init.body)) as { system?: string; messages: Array<{ role: string }> };
    expect(body.system).toBe("seja breve");
    expect(body.messages[0].role).toBe("user");
  });

  it("ERNIE: troca token uma vez (cache) e lê result", async () => {
    const calls = mockFetch((url) =>
      url.includes("oauth/2.0/token")
        ? { body: { access_token: "tok-123", expires_in: 3600 } }
        : { body: { result: "resposta ERNIE" } },
    );
    const cfg: AiResolvedConfig = { providerId: "baidu-ernie", apiKey: "ak-ernie", secretKey: "sk-ernie", model: "ernie-bot-4" };
    expect(await callAiProvider(cfg, msgs)).toBe("resposta ERNIE");
    expect(await callAiProvider(cfg, msgs)).toBe("resposta ERNIE");
    const tokenCalls = calls.filter((c) => c.url.includes("oauth/2.0/token"));
    expect(tokenCalls).toHaveLength(1);
    const chatCall = calls.find((c) => c.url.includes("wenxinworkshop/chat/ernie-bot-4"));
    expect(chatCall?.url).toContain("access_token=tok-123");
  });

  it("erro HTTP do provedor -> null (fallback do chamador)", async () => {
    mockFetch(() => ({ status: 401, body: { error: { message: "invalid key" } } }));
    const out = await callAiProvider({ providerId: "openai", apiKey: "bad", model: "gpt-4o-mini" }, msgs);
    expect(out).toBeNull();
  });
});
