import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { providerConnections, type ProviderConnectionRow } from "@/db/schema";
import { decryptSecret, encryptSecret, isEncrypted } from "./crypto";
import {
  PROVIDERS,
  fieldByKey,
  type IntegrationChannel,
  type IntegrationStatus,
  type ProviderDefinition,
} from "./registry";

/**
 * Conexões por empresa (tenant) + resolução de status do catálogo e de
 * remetente para as campanhas. Segredos ficam criptografados no banco;
 * tudo aqui é server-only.
 */

export interface CatalogItem {
  provider: ProviderDefinition;
  status: IntegrationStatus;
  /** de onde vem o status: conexão da empresa ou variável de ambiente global */
  source: "company" | "env" | null;
  detail: string | null;
  lastValidatedAt: string | null;
  lastError: string | null;
  /** valores públicos salvos (para pré-preencher o wizard) — sem segredos */
  publicConfig: Record<string, string>;
}

export interface ResolvedSender {
  providerId: string;
  channel: IntegrationChannel;
  config: Record<string, string>;
}

const env = (key: string) => process.env[key]?.trim() || "";

function isMissingTable(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.message} ${(err as { cause?: unknown }).cause ?? ""}` : String(err);
  return /provider_connections/.test(msg) && /(does not exist|42P01|undefined)/i.test(msg);
}

/** True se as env legadas já configuram o provedor (escopo global). */
export function envConfigured(provider: ProviderDefinition): boolean {
  switch (provider.id) {
    case "resend":
      return Boolean(env("RESEND_API_KEY") && (env("RESEND_FROM") || env("EMAIL_FROM")));
    case "amazon-ses":
      return Boolean(env("AWS_SES_ACCESS_KEY_ID") && env("AWS_SES_SECRET_ACCESS_KEY"));
    case "smtp":
      return Boolean(env("SMTP_HOST"));
    case "brevo":
      return Boolean(env("BREVO_API_KEY"));
    case "twilio":
      return Boolean(
        env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM_NUMBER") || env("TWILIO_MESSAGING_SERVICE_SID")),
      );
    case "pushfy":
      return Boolean(env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN"));
    case "pushfy-voice":
      return Boolean(
        (env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN")) &&
          (env("PUSHFY_VOICE_AUDIO_NAME") || env("PUSHFY_AUDIO_NAME")),
      );
    case "whatsapp-meta":
      return Boolean(env("WHATSAPP_ACCESS_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID"));
    case "telegram-bot":
      return Boolean(env("TELEGRAM_BOT_TOKEN"));
    case "openai":
      return Boolean(env("OPENAI_API_KEY"));
    case "anthropic":
      return Boolean(env("ANTHROPIC_API_KEY"));
    case "openrouter":
      return Boolean(env("OPENROUTER_API_KEY"));
    case "xai":
      return Boolean(env("XAI_API_KEY"));
    case "baidu-ernie":
      return Boolean(env("BAIDU_ERNIE_API_KEY") && env("BAIDU_ERNIE_SECRET_KEY"));
    case "facebook":
      return Boolean(env("FACEBOOK_ACCESS_TOKEN") && env("FACEBOOK_PAGE_ID"));
    case "instagram":
      return Boolean((env("INSTAGRAM_ACCESS_TOKEN") || env("META_INSTAGRAM_ACCESS_TOKEN")) && env("INSTAGRAM_ACCOUNT_ID"));
    case "snapchat":
      return Boolean(env("SNAPCHAT_ACCESS_TOKEN"));
    case "tiktok":
      return Boolean(env("TIKTOK_ACCESS_TOKEN"));
    case "twitter-x":
      return Boolean(env("TWITTER_BEARER_TOKEN") || env("X_BEARER_TOKEN"));
    case "zapier":
      return Boolean(env("ZAPIER_WEBHOOK_URL"));
    case "n8n":
      return Boolean(env("N8N_WEBHOOK_URL"));
    default:
      return false;
  }
}

function toCatalogItem(provider: ProviderDefinition, row: ProviderConnectionRow | undefined): CatalogItem {
  if (row) {
    const publicConfig: Record<string, string> = {};
    for (const [k, v] of Object.entries(row.config ?? {})) {
      if (!fieldByKey(provider, k)?.secret && !isEncrypted(v)) publicConfig[k] = v;
    }
    return {
      provider,
      status: row.status,
      source: "company",
      detail:
        row.status === "connected"
          ? "Conectada para esta empresa"
          : row.status === "error"
            ? "Falha na última validação — reconecte"
            : row.status === "configuring"
              ? "Rascunho salvo — termine de configurar"
              : null,
      lastValidatedAt: row.lastValidatedAt?.toISOString() ?? null,
      lastError: row.lastError,
      publicConfig,
    };
  }
  if (envConfigured(provider)) {
    return {
      provider,
      status: "connected",
      source: "env",
      detail: "Conectada globalmente via .env",
      lastValidatedAt: null,
      lastError: null,
      publicConfig: {},
    };
  }
  return {
    provider,
    status: "not_connected",
    source: null,
    detail: null,
    lastValidatedAt: null,
    lastError: null,
    publicConfig: {},
  };
}

/**
 * Catálogo com status resolvido. Se a tabela ainda não existir
 * (migration 0005 não aplicada), devolve só o status via .env e sinaliza
 * `tableMissing` para a tela orientar a migração — nunca quebra a página.
 */
export async function resolveCatalog(
  companyId: string | null,
): Promise<{ items: CatalogItem[]; tableMissing: boolean }> {
  let rows: ProviderConnectionRow[] = [];
  let tableMissing = false;
  if (companyId) {
    try {
      rows = await db.select().from(providerConnections).where(eq(providerConnections.companyId, companyId));
    } catch (err) {
      if (isMissingTable(err)) {
        tableMissing = true;
        console.error("[integrations] provider_connections ausente — rode npm run db:migrate");
      } else {
        throw err;
      }
    }
  }
  const byProvider = new Map(rows.map((r) => [r.providerId, r]));
  return { items: PROVIDERS.map((p) => toCatalogItem(p, byProvider.get(p.id))), tableMissing };
}

export async function getConnection(companyId: string, providerId: string) {
  const [row] = await db
    .select()
    .from(providerConnections)
    .where(and(eq(providerConnections.companyId, companyId), eq(providerConnections.providerId, providerId)))
    .limit(1);
  return row ?? null;
}

/** Config descriptografada (server-only) ou null se não houver conexão. */
export async function getDecryptedConfig(
  companyId: string,
  providerId: string,
): Promise<Record<string, string> | null> {
  const row = await getConnection(companyId, providerId);
  if (!row) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row.config ?? {})) {
    out[k] = isEncrypted(v) ? decryptSecret(v) : v;
  }
  return out;
}

export async function upsertConnection(input: {
  companyId: string;
  providerId: string;
  status: Exclude<IntegrationStatus, "not_connected">;
  config: Record<string, string>;
  lastError?: string | null;
  validated?: boolean;
  createdBy?: string | null;
}): Promise<void> {
  const provider = PROVIDERS.find((p) => p.id === input.providerId);
  const stored: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.config)) {
    if (v === undefined || v === null || v === "") continue;
    stored[k] = fieldByKey(provider!, k)?.secret ? encryptSecret(v) : v;
  }
  const now = new Date();
  const values = {
    companyId: input.companyId,
    providerId: input.providerId,
    status: input.status,
    config: stored,
    lastError: input.lastError ?? null,
    lastValidatedAt: input.validated ? now : undefined,
    createdBy: input.createdBy ?? null,
    updatedAt: now,
  };
  await db
    .insert(providerConnections)
    .values(values)
    .onConflictDoUpdate({
      target: [providerConnections.companyId, providerConnections.providerId],
      set: {
        status: values.status,
        config: stored,
        lastError: values.lastError,
        ...(input.validated ? { lastValidatedAt: now } : {}),
        updatedAt: now,
      },
    });
}

export async function deleteConnection(companyId: string, providerId: string): Promise<void> {
  await db
    .delete(providerConnections)
    .where(and(eq(providerConnections.companyId, companyId), eq(providerConnections.providerId, providerId)));
}

/**
 * Remetentes resolvidos para uma empresa, na ordem do registry por canal.
 * Conexões da empresa (status connected) têm precedência; provedores só
 * via .env entram como fallback global. Usado pelas campanhas.
 */
export async function resolveSenders(companyId: string | null): Promise<ResolvedSender[]> {
  const senders: ResolvedSender[] = [];
  const seen = new Set<string>();

  if (companyId) {
    try {
      const rows = await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.companyId, companyId));
      const byProvider = new Map(rows.map((r) => [r.providerId, r]));
      for (const provider of PROVIDERS) {
        const row = byProvider.get(provider.id);
        if (!row || row.status !== "connected") continue;
        const config = await getDecryptedConfig(companyId, provider.id);
        if (config && Object.keys(config).length > 0) {
          senders.push({ providerId: provider.id, channel: provider.channel, config });
          seen.add(provider.id);
        }
      }
    } catch (err) {
      if (!isMissingTable(err)) throw err;
    }
  }

  for (const provider of PROVIDERS) {
    if (seen.has(provider.id) || !envConfigured(provider)) continue;
    senders.push({ providerId: provider.id, channel: provider.channel, config: envSenderConfig(provider.id) });
  }
  return senders;
}

/** Config (server-only) de um provedor a partir das variáveis .env legadas. */
export function envSenderConfig(providerId: string): Record<string, string> {
  switch (providerId) {
    case "resend":
      return { apiKey: env("RESEND_API_KEY"), fromEmail: env("RESEND_FROM") || env("EMAIL_FROM") };
    case "amazon-ses":
      return {
        accessKeyId: env("AWS_SES_ACCESS_KEY_ID"),
        secretAccessKey: env("AWS_SES_SECRET_ACCESS_KEY"),
        region: env("AWS_SES_REGION") || env("AWS_REGION") || "us-east-1",
        fromEmail: env("SES_FROM") || env("EMAIL_FROM"),
      };
    case "smtp":
      return {
        host: env("SMTP_HOST"),
        port: env("SMTP_PORT") || "587",
        secure: env("SMTP_SECURE") === "true" ? "tls" : "starttls",
        user: env("SMTP_USER"),
        pass: env("SMTP_PASS"),
        fromEmail: env("EMAIL_FROM") || env("SMTP_USER"),
      };
    case "brevo":
      return { apiKey: env("BREVO_API_KEY"), senderId: env("BREVO_SENDER") || "CRM" };
    case "twilio":
      return {
        accountSid: env("TWILIO_ACCOUNT_SID"),
        authToken: env("TWILIO_AUTH_TOKEN"),
        fromNumber: env("TWILIO_FROM_NUMBER"),
        messagingServiceSid: env("TWILIO_MESSAGING_SERVICE_SID"),
      };
    case "pushfy":
      return {
        apiToken: env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN"),
        senderId: env("PUSHFY_SENDER") || env("PUSHFY_FROM"),
      };
    case "pushfy-voice":
      return {
        apiToken: env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN"),
        audioName: env("PUSHFY_VOICE_AUDIO_NAME") || env("PUSHFY_AUDIO_NAME"),
      };
    case "whatsapp-meta":
      return {
        accessToken: env("WHATSAPP_ACCESS_TOKEN"),
        phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"),
        apiVersion: env("WHATSAPP_API_VERSION") || "v21.0",
      };
    case "telegram-bot":
      return { botToken: env("TELEGRAM_BOT_TOKEN") };
    case "openai":
      return { apiKey: env("OPENAI_API_KEY"), model: env("OPENAI_MODEL") || "gpt-4o-mini" };
    case "anthropic":
      return { apiKey: env("ANTHROPIC_API_KEY"), model: env("ANTHROPIC_MODEL") || "claude-sonnet-4-5" };
    case "openrouter":
      return { apiKey: env("OPENROUTER_API_KEY"), model: env("OPENROUTER_MODEL") || "openai/gpt-4o-mini" };
    case "xai":
      return { apiKey: env("XAI_API_KEY"), model: env("XAI_MODEL") || "grok-4" };
    case "baidu-ernie":
      return {
        apiKey: env("BAIDU_ERNIE_API_KEY"),
        secretKey: env("BAIDU_ERNIE_SECRET_KEY"),
        model: env("BAIDU_ERNIE_MODEL") || "ernie-bot-4",
      };
    case "facebook":
      return {
        accessToken: env("FACEBOOK_ACCESS_TOKEN"),
        pageId: env("FACEBOOK_PAGE_ID"),
        apiVersion: env("FACEBOOK_API_VERSION") || env("META_API_VERSION") || "v21.0",
      };
    case "instagram":
      return {
        accessToken: env("INSTAGRAM_ACCESS_TOKEN") || env("META_INSTAGRAM_ACCESS_TOKEN"),
        accountId: env("INSTAGRAM_ACCOUNT_ID"),
        apiVersion: env("INSTAGRAM_API_VERSION") || env("META_API_VERSION") || "v21.0",
      };
    case "snapchat":
      return {
        accessToken: env("SNAPCHAT_ACCESS_TOKEN"),
        adAccountId: env("SNAPCHAT_AD_ACCOUNT_ID"),
      };
    case "tiktok":
      return {
        accessToken: env("TIKTOK_ACCESS_TOKEN"),
        openId: env("TIKTOK_OPEN_ID"),
      };
    case "twitter-x":
      return {
        bearerToken: env("TWITTER_BEARER_TOKEN") || env("X_BEARER_TOKEN"),
        userAccessToken: env("TWITTER_USER_ACCESS_TOKEN") || env("X_USER_ACCESS_TOKEN"),
        username: env("TWITTER_USERNAME") || env("X_USERNAME"),
      };
    case "zapier":
      return { webhookUrl: env("ZAPIER_WEBHOOK_URL") };
    case "n8n":
      return {
        webhookUrl: env("N8N_WEBHOOK_URL"),
        authToken: env("N8N_AUTH_TOKEN") || env("N8N_WEBHOOK_TOKEN"),
      };
    default:
      return {};
  }
}

/** Status por canal (empresa primeiro, .env como fallback) para os badges de campanha. */
export async function getChannelStatusesForCompany(companyId: string | null) {
  const senders = await resolveSenders(companyId).catch(() => [] as ResolvedSender[]);
  // Somente os canais de campanha (social/automation/ai não enviam campanha).
  const channels = ["email", "sms", "whatsapp", "telegram", "voice"] as const;
  return channels.map((channel) => {
    const sender = senders.find((s) => s.channel === channel);
    return {
      channel,
      configured: Boolean(sender),
      mode: sender ? ("real" as const) : ("simulado" as const),
      providerId: sender?.providerId ?? null,
      detail: sender
        ? PROVIDERS.find((p) => p.id === sender.providerId)?.name ?? sender.providerId
        : "Sem provedor conectado — envios simulados",
    };
  });
}
