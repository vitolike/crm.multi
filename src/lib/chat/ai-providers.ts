/**
 * Provedores de IA/LLM do canal "ai" do catálogo de integrações:
 * OpenAI (ChatGPT), Anthropic (Claude), OpenRouter, xAI (Grok) e Baidu ERNIE.
 *
 * Resolução de configuração (ordem):
 *  1. conexão da empresa no banco (wizard /integrations, segredos criptografados)
 *     via resolveSenders — primeiro provedor "ai" conectado na ordem do catálogo;
 *  2. variáveis .env legadas (OPENAI_API_KEY etc.), com override AI_PROVIDER
 *     (openai|chatgpt|anthropic|claude|openrouter|xai|grok|baidu-ernie|ernie).
 *
 * Defaults de modelo espelham envSenderConfig em integrations/connections.ts.
 * Server-only (usa fetch + banco via connections).
 */
import { resolveSenders } from "@/lib/integrations/connections";

export const AI_PROVIDER_IDS = ["openai", "anthropic", "openrouter", "xai", "baidu-ernie"] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export interface AiResolvedConfig {
  providerId: AiProviderId;
  apiKey: string;
  secretKey?: string;
  model: string;
}

export interface AiMessage { role: string; content: string }
export interface AiCallOpts { json?: boolean; temperature?: number }

const DEFAULT_MODELS: Record<AiProviderId, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
  openrouter: "openai/gpt-4o-mini",
  xai: "grok-4",
  "baidu-ernie": "ernie-bot-4",
};

const PROVIDER_ALIASES: Record<string, AiProviderId> = {
  openai: "openai",
  chatgpt: "openai",
  anthropic: "anthropic",
  claude: "anthropic",
  openrouter: "openrouter",
  xai: "xai",
  grok: "xai",
  "baidu-ernie": "baidu-ernie",
  baidu: "baidu-ernie",
  ernie: "baidu-ernie",
};

const env = (key: string) => process.env[key]?.trim() || "";

function envConfigFor(providerId: AiProviderId): AiResolvedConfig | null {
  switch (providerId) {
    case "openai":
      return env("OPENAI_API_KEY")
        ? { providerId, apiKey: env("OPENAI_API_KEY"), model: env("OPENAI_MODEL") || DEFAULT_MODELS.openai }
        : null;
    case "anthropic":
      return env("ANTHROPIC_API_KEY")
        ? { providerId, apiKey: env("ANTHROPIC_API_KEY"), model: env("ANTHROPIC_MODEL") || DEFAULT_MODELS.anthropic }
        : null;
    case "openrouter":
      return env("OPENROUTER_API_KEY")
        ? { providerId, apiKey: env("OPENROUTER_API_KEY"), model: env("OPENROUTER_MODEL") || DEFAULT_MODELS.openrouter }
        : null;
    case "xai":
      return env("XAI_API_KEY")
        ? { providerId, apiKey: env("XAI_API_KEY"), model: env("XAI_MODEL") || DEFAULT_MODELS.xai }
        : null;
    case "baidu-ernie":
      return env("BAIDU_ERNIE_API_KEY") && env("BAIDU_ERNIE_SECRET_KEY")
        ? {
            providerId,
            apiKey: env("BAIDU_ERNIE_API_KEY"),
            secretKey: env("BAIDU_ERNIE_SECRET_KEY"),
            model: env("BAIDU_ERNIE_MODEL") || DEFAULT_MODELS["baidu-ernie"],
          }
        : null;
  }
}

/** Config via .env (sem banco): AI_PROVIDER tem precedência; senão ordem do catálogo. */
export function envAiConfig(): AiResolvedConfig | null {
  const override = PROVIDER_ALIASES[env("AI_PROVIDER").toLowerCase()];
  if (override) return envConfigFor(override);
  for (const id of AI_PROVIDER_IDS) {
    const cfg = envConfigFor(id);
    if (cfg) return cfg;
  }
  return null;
}

function configFromSender(providerId: string, config: Record<string, string>): AiResolvedConfig | null {
  if (!(AI_PROVIDER_IDS as readonly string[]).includes(providerId)) return null;
  const id = providerId as AiProviderId;
  const apiKey = config.apiKey?.trim() || "";
  if (!apiKey) return null;
  if (id === "baidu-ernie" && !config.secretKey?.trim()) return null;
  return {
    providerId: id,
    apiKey,
    secretKey: config.secretKey?.trim() || undefined,
    model: config.model?.trim() || DEFAULT_MODELS[id],
  };
}

/** Resolução completa: conexão da empresa (banco) > .env. */
export async function resolveAiConfig(companyId?: string | null): Promise<AiResolvedConfig | null> {
  if (companyId) {
    try {
      const senders = await resolveSenders(companyId);
      for (const sender of senders) {
        if (sender.channel !== "ai") continue;
        const cfg = configFromSender(sender.providerId, sender.config);
        if (cfg) return cfg;
      }
    } catch {
      /* banco indisponível: cai para .env */
    }
  }
  return envAiConfig();
}

async function fetchJson(url: string, init: RequestInit): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI-compatible (OpenAI, OpenRouter, xAI). */
async function callOpenAiCompatible(
  baseUrl: string,
  config: AiResolvedConfig,
  messages: AiMessage[],
  opts: AiCallOpts,
  extraHeaders: Record<string, string> = {},
): Promise<string | null> {
  const { status, json } = await fetchJson(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}`, ...extraHeaders },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: opts.temperature ?? 0.4,
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (status < 200 || status >= 300 || !json) return null;
  const choices = json.choices as Array<{ message?: { content?: string } }> | undefined;
  return choices?.[0]?.message?.content?.trim() || null;
}

async function callAnthropic(config: AiResolvedConfig, messages: AiMessage[], opts: AiCallOpts): Promise<string | null> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const rest = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
  const { status, json } = await fetchJson("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1024,
      ...(system ? { system } : {}),
      messages: rest.length ? rest : [{ role: "user", content: "" }],
      temperature: opts.temperature ?? 0.4,
    }),
  });
  if (status < 200 || status >= 300 || !json) return null;
  const content = json.content as Array<{ type?: string; text?: string }> | undefined;
  const text = (content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
  return text || null;
}

/* ERNIE: access_token OAuth passa a ser exigido; cache em memória até perto do vencimento. */
const ernieTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function ernieAccessToken(apiKey: string, secretKey: string): Promise<string | null> {
  const cacheKey = `${apiKey}:${secretKey}`;
  const cached = ernieTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const params = new URLSearchParams({ grant_type: "client_credentials", client_id: apiKey, client_secret: secretKey });
  const { status, json } = await fetchJson(`https://aip.baidubce.com/oauth/2.0/token?${params.toString()}`, { method: "POST" });
  const token = json?.access_token;
  if (status !== 200 || typeof token !== "string") return null;
  const expiresIn = typeof json?.expires_in === "number" ? (json.expires_in as number) : 2592000;
  ernieTokenCache.set(cacheKey, { token, expiresAt: Date.now() + expiresIn * 1000 });
  return token;
}

async function callErnie(config: AiResolvedConfig, messages: AiMessage[], opts: AiCallOpts): Promise<string | null> {
  if (!config.secretKey) return null;
  const token = await ernieAccessToken(config.apiKey, config.secretKey);
  if (!token) return null;
  const model = encodeURIComponent(config.model);
  const { status, json } = await fetchJson(
    `https://aip.baidubce.com/rpc/2.0/ai_custom/v1/wenxinworkshop/chat/${model}?access_token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, temperature: opts.temperature ?? 0.4 }),
    },
  );
  if (status < 200 || status >= 300 || !json) return null;
  return typeof json.result === "string" ? json.result.trim() || null : null;
}

/** Chama o provedor da config resolvida. Retorna null em qualquer erro (fallback do chamador). */
export async function callAiProvider(
  config: AiResolvedConfig,
  messages: AiMessage[],
  opts: AiCallOpts = {},
): Promise<string | null> {
  try {
    switch (config.providerId) {
      case "openai":
        return await callOpenAiCompatible("https://api.openai.com/v1", config, messages, opts);
      case "openrouter":
        return await callOpenAiCompatible("https://openrouter.ai/api/v1", config, messages, opts, {
          ...(env("OPENROUTER_HTTP_REFERER") ? { "HTTP-Referer": env("OPENROUTER_HTTP_REFERER") } : {}),
          "X-Title": env("OPENROUTER_APP_TITLE") || "CRM Multi",
        });
      case "xai":
        return await callOpenAiCompatible("https://api.x.ai/v1", config, messages, opts);
      case "anthropic":
        return await callAnthropic(config, messages, opts);
      case "baidu-ernie":
        return await callErnie(config, messages, opts);
      default:
        return null;
    }
  } catch {
    return null;
  }
}
