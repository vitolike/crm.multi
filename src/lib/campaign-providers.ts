import type { CampaignChannel } from "@/db/schema";
import type { ResolvedSender } from "@/lib/integrations/connections";
import { envSenderConfig } from "@/lib/integrations/connections";
import { sesRequest } from "@/lib/integrations/ses";

/**
 * Envio multicanal das campanhas.
 *
 * Resolução de remetente (por canal, nesta ordem):
 *  1. conexão da empresa (tenant) com status "connected" — secrets
 *     criptografados no banco; ver lib/integrations/connections.ts;
 *  2. provedor configurado via variáveis de ambiente (legado/global);
 *  3. webhook genérico por canal (EMAIL_WEBHOOK_URL etc.);
 *  4. modo SIMULADO: entrega registrada como `simulated` (nunca enviada),
 *     para o fluxo completo funcionar em dev/demo sem credenciais.
 *
 * Vários provedores por canal podem estar conectados; o primeiro da
 * ordem do registry é usado. Há fallback automático para o próximo
 * provedor do canal SOMENTE em erro transitório (timeout/rede, HTTP
 * 429 ou 5xx) — ver isTransientError; erro de conteúdo (template não
 * aprovado, número inválido, sem crédito, credencial) falha na hora.
 */

export interface ChannelSendInput {
  channel: CampaignChannel;
  recipient: string;
  subject?: string | null;
  body: string;
  /** HTML (canal email, do editor visual). Ausente = envia só texto. */
  html?: string | null;
  /** Responda-para (canal email); cai no padrão do provedor se ausente. */
  replyTo?: string | null;
}

export interface ChannelSendResult {
  ok: boolean;
  simulated?: boolean;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
}

export interface ChannelConfigStatus {
  channel: CampaignChannel;
  configured: boolean;
  /** real = provedor oficial/SMTP · webhook = endpoint generico · simulado = dry-run */
  mode: "real" | "webhook" | "simulado";
  detail: string;
}

const env = (key: string) => process.env[key]?.trim() || "";

export function normalizePhoneE164(recipient: string): string {
  const trimmed = recipient.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`; // BR: DDD + numero
  return `+${digits}`;
}

export function whatsappId(recipient: string): string {
  return normalizePhoneE164(recipient).replace("+", "");
}

/** Status por canal apenas pelas variáveis .env (legado, síncrono). */
export function getChannelConfigStatus(): ChannelConfigStatus[] {
  const emailReal = Boolean(
    env("SMTP_HOST") || env("RESEND_API_KEY") || env("AWS_SES_ACCESS_KEY_ID"),
  );
  const whatsappReal = Boolean(env("WHATSAPP_ACCESS_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID"));
  const smsReal = Boolean(
    (env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM_NUMBER") || env("TWILIO_MESSAGING_SERVICE_SID"))) ||
      env("BREVO_API_KEY") ||
      env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN"),
  );
  const telegramReal = Boolean(env("TELEGRAM_BOT_TOKEN"));
  const voiceReal = Boolean(
    (env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN")) &&
      (env("PUSHFY_VOICE_AUDIO_NAME") || env("PUSHFY_AUDIO_NAME")),
  );

  return [
    emailReal
      ? { channel: "email", configured: true, mode: "real", detail: "Provedor de e-mail configurado" }
      : env("EMAIL_WEBHOOK_URL")
        ? { channel: "email", configured: true, mode: "webhook", detail: "Webhook de e-mail configurado" }
        : { channel: "email", configured: false, mode: "simulado", detail: "Sem provedor/webhook — envios simulados" },
    whatsappReal
      ? { channel: "whatsapp", configured: true, mode: "real", detail: "Meta Cloud API configurada" }
      : env("WHATSAPP_WEBHOOK_URL")
        ? { channel: "whatsapp", configured: true, mode: "webhook", detail: "Webhook de WhatsApp configurado" }
        : { channel: "whatsapp", configured: false, mode: "simulado", detail: "Sem token Meta/webhook — envios simulados" },
    smsReal
      ? { channel: "sms", configured: true, mode: "real", detail: "Provedor de SMS configurado" }
      : env("SMS_WEBHOOK_URL")
        ? { channel: "sms", configured: true, mode: "webhook", detail: "Webhook de SMS configurado" }
        : { channel: "sms", configured: false, mode: "simulado", detail: "Sem provedor/webhook — envios simulados" },
    telegramReal
      ? { channel: "telegram", configured: true, mode: "real", detail: "Bot API configurada" }
      : { channel: "telegram", configured: false, mode: "simulado", detail: "Sem TELEGRAM_BOT_TOKEN — envios simulados" },
    voiceReal
      ? { channel: "voice", configured: true, mode: "real", detail: "Pushfy Voz configurada" }
      : { channel: "voice", configured: false, mode: "simulado", detail: "Sem token Pushfy + nome do áudio — envios simulados" },
  ];
}

/** Erro transitório (timeout/rede, 429, 5xx) autoriza tentar o próximo provedor do canal. */
export function isTransientError(error: string | null | undefined): boolean {
  if (!error) return false;
  // Um 4xx (exceto 429) é erro de conteúdo mesmo se o corpo mencionar "timeout".
  if (/\bHTTP 4\d{2}\b/.test(error) && !/\bHTTP 429\b/.test(error)) return false;
  return /\bHTTP (429|5\d{2})\b|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|fetch failed|network|socket hang up/i.test(error);
}

function simulated(channel: CampaignChannel): ChannelSendResult {
  return {
    ok: true,
    simulated: true,
    provider: `simulado:${channel}`,
    providerMessageId: null,
    error: null,
  };
}

function failure(provider: string, error: unknown): ChannelSendResult {
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, provider, providerMessageId: null, error: message.slice(0, 500) };
}

async function postJson(url: string, payload: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${text.slice(0, 300)}`.trim());
  }
  return json;
}

/* ------------------------------------------------------------ por provedor */

type Cfg = Record<string, string>;

async function sendResend(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "resend";
  try {
    const from = cfg.fromName ? `${cfg.fromName} <${cfg.fromEmail}>` : cfg.fromEmail;
    const json = await postJson(
      "https://api.resend.com/emails",
      {
        from,
        to: [input.recipient],
        subject: input.subject?.trim() || "(sem assunto)",
        text: input.body,
        ...(input.html ? { html: input.html } : {}),
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      },
      { Authorization: `Bearer ${cfg.apiKey}` },
    );
    return { ok: true, provider, providerMessageId: typeof json?.id === "string" ? json.id : null, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendSes(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "amazon-ses";
  try {
    const from = cfg.fromName ? `${cfg.fromName} <${cfg.fromEmail}>` : cfg.fromEmail;
    const r = await sesRequest(
      { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, region: cfg.region || "us-east-1" },
      "POST",
      "/v2/email/outbound-emails",
      {
        FromEmailAddress: from,
        Destination: { ToAddresses: [input.recipient] },
        ...(input.replyTo ? { ReplyToAddresses: [input.replyTo] } : {}),
        Content: {
          Simple: {
            Subject: { Data: input.subject?.trim() || "(sem assunto)" },
            Body: {
              Text: { Data: input.body },
              ...(input.html ? { Html: { Data: input.html } } : {}),
            },
          },
        },
      },
    );
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status} ${r.text.slice(0, 300)}`.trim());
    const id = typeof r.json?.MessageId === "string" ? r.json.MessageId : null;
    return { ok: true, provider, providerMessageId: id, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendSmtp(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "smtp";
  try {
    const nodemailer = (await import("nodemailer")).default;
    const port = Number(cfg.port || "587");
    const transport = nodemailer.createTransport({
      host: cfg.host,
      port,
      secure: cfg.secure === "tls" || port === 465,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass ?? "" } : undefined,
    });
    const from = cfg.fromName ? `${cfg.fromName} <${cfg.fromEmail}>` : cfg.fromEmail;
    const info = await transport.sendMail({
      from,
      to: input.recipient,
      subject: input.subject?.trim() || "(sem assunto)",
      text: input.body,
      ...(input.html ? { html: input.html } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    });
    return { ok: true, provider, providerMessageId: info.messageId ?? null, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendBrevo(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "brevo";
  try {
    const json = await postJson(
      "https://api.brevo.com/v3/transactionalSMS/send",
      {
        sender: (cfg.senderId || "CRM").slice(0, 11),
        recipient: normalizePhoneE164(input.recipient),
        content: input.body,
      },
      { "api-key": cfg.apiKey, accept: "application/json" },
    );
    const messageId = typeof json?.messageId === "number" ? String(json.messageId) : null;
    return { ok: true, provider, providerMessageId: messageId, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendTwilio(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "twilio";
  try {
    const form = new URLSearchParams({ To: normalizePhoneE164(input.recipient), Body: input.body });
    if (cfg.messagingServiceSid) form.set("MessagingServiceSid", cfg.messagingServiceSid);
    else form.set("From", cfg.fromNumber);
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(20_000),
      },
    );
    const text = await res.text().catch(() => "");
    if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 300)}`.trim());
    let messageId: string | null = null;
    try {
      messageId = (JSON.parse(text) as { sid?: string }).sid ?? null;
    } catch {
      messageId = null;
    }
    return { ok: true, provider, providerMessageId: messageId, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendPushfy(
  cfg: Cfg,
  input: ChannelSendInput,
  voice = false,
): Promise<ChannelSendResult> {
  const provider = voice ? "pushfy-voice" : "pushfy";
  try {
    const token = (cfg.apiToken ?? "").trim();
    if (!token) throw new Error("Token Pushfy ausente na conexão.");
    // Voz: mesmo /webapi, mas `audio` = nome do .mp3 já cadastrado na Pushfy
    // (POST /audio) no lugar de `text` — a mensagem vira ligação torpedo.
    const audioName = voice ? (cfg.audioName ?? "").trim() : "";
    if (voice && !audioName) {
      throw new Error("Nome do áudio Pushfy (audioName) ausente na conexão — cadastre o .mp3 na Pushfy e informe o nome exato.");
    }
    const extId = `crm-${crypto.randomUUID()}`;
    const message: Record<string, unknown> = voice
      ? {
          destinations: [{ to: whatsappId(input.recipient) }],
          audio: audioName,
          ext_id: extId,
        }
      : {
          destinations: [{ to: whatsappId(input.recipient) }],
          text: input.body,
          ext_id: extId,
        };
    if (!voice && cfg.senderId?.trim()) message.from = cfg.senderId.trim();
    // Docs oficiais aceitam o token no header Bearer (recomendado) e também
    // no corpo ({ token, messages }) — enviamos os dois por compatibilidade.
    const json = await postJson(
      "https://portal.pushfy.com/webapi",
      { token, messages: [message] },
      { Authorization: `Bearer ${token}`, accept: "application/json" },
    );
    // 200 { accepted, queued } (OpenAPI) ou array de itens aceitos (docs de
    // envio múltiplo). accepted=0 = número inválido ignorado pela Pushfy.
    const accepted =
      typeof json?.accepted === "number"
        ? json.accepted
        : typeof json?.queued === "number"
          ? json.queued
          : Array.isArray(json)
            ? json.length
            : null;
    if (accepted === 0) {
      throw new Error("Pushfy não aceitou a mensagem (accepted=0) — número inválido ou sem rota/saldo para o destino.");
    }
    const itemId =
      (typeof json?.id === "string" && json.id) ||
      (typeof json?.messageId === "string" && json.messageId) ||
      (Array.isArray(json) && typeof (json[0] as { id?: unknown })?.id === "string"
        ? ((json[0] as { id: string }).id as string)
        : null);
    return { ok: true, provider, providerMessageId: itemId ?? extId, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendWhatsappMeta(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "meta-whatsapp";
  try {
    const version = cfg.apiVersion || "v21.0";
    // ponytail: texto simples (janela de 24h da conversa). Para marketing
    // fora da janela, a Meta exige templates aprovados — troque o payload
    // para type:"template" quando tiver um template aprovado.
    const json = await postJson(
      `https://graph.facebook.com/${version}/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: whatsappId(input.recipient),
        type: "text",
        text: { body: input.body },
      },
      { Authorization: `Bearer ${cfg.accessToken}` },
    );
    const messages = json?.messages as Array<{ id?: string }> | undefined;
    return { ok: true, provider, providerMessageId: messages?.[0]?.id ?? null, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendTelegramBot(cfg: Cfg, input: ChannelSendInput): Promise<ChannelSendResult> {
  const provider = "telegram-bot";
  try {
    const json = await postJson(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      chat_id: input.recipient,
      text: input.body,
    });
    const result = json?.result as { message_id?: number } | undefined;
    return {
      ok: true,
      provider,
      providerMessageId: result?.message_id != null ? String(result.message_id) : null,
      error: null,
    };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendViaSender(sender: ResolvedSender, input: ChannelSendInput): Promise<ChannelSendResult> {
  switch (sender.providerId) {
    case "resend": return sendResend(sender.config, input);
    case "amazon-ses": return sendSes(sender.config, input);
    case "smtp": return sendSmtp(sender.config, input);
    case "brevo": return sendBrevo(sender.config, input);
    case "twilio": return sendTwilio(sender.config, input);
    case "pushfy": return sendPushfy(sender.config, input);
    case "pushfy-voice": return sendPushfy(sender.config, input, true);
    case "whatsapp-meta": return sendWhatsappMeta(sender.config, input);
    case "telegram-bot": return sendTelegramBot(sender.config, input);
    default: return failure(sender.providerId, new Error("Provedor não suportado para envio"));
  }
}

/* ------------------------------------------------- legado: .env + webhooks */

async function sendGenericWebhook(
  channel: CampaignChannel,
  url: string,
  secretEnv: string,
  payload: Record<string, unknown>,
): Promise<ChannelSendResult> {
  const provider = `webhook:${channel}`;
  try {
    const secret = env(secretEnv);
    const json = await postJson(url, payload, secret ? { "X-Provider-Secret": secret } : {});
    const messageId =
      (typeof json?.id === "string" && json.id) ||
      (typeof json?.message_id === "string" && json.message_id) ||
      (typeof json?.provider_message_id === "string" && json.provider_message_id) ||
      null;
    return { ok: true, provider, providerMessageId: messageId, error: null };
  } catch (err) {
    return failure(provider, err);
  }
}

async function sendLegacy(input: ChannelSendInput): Promise<ChannelSendResult> {
  switch (input.channel) {
    case "email": {
      if (env("SMTP_HOST")) return sendSmtp(envSenderConfig("smtp"), input);
      if (env("RESEND_API_KEY")) return sendResend(envSenderConfig("resend"), input);
      if (env("AWS_SES_ACCESS_KEY_ID")) return sendSes(envSenderConfig("amazon-ses"), input);
      if (env("EMAIL_WEBHOOK_URL")) {
        return sendGenericWebhook("email", env("EMAIL_WEBHOOK_URL"), "EMAIL_WEBHOOK_SECRET", {
          to: input.recipient,
          subject: input.subject ?? null,
          body: input.body,
          text: input.body,
          ...(input.html ? { html: input.html } : {}),
          ...(input.replyTo ? { reply_to: input.replyTo, replyTo: input.replyTo } : {}),
        });
      }
      return simulated("email");
    }
    case "whatsapp": {
      if (env("WHATSAPP_ACCESS_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID")) {
        return sendWhatsappMeta(envSenderConfig("whatsapp-meta"), input);
      }
      if (env("WHATSAPP_WEBHOOK_URL")) {
        return sendGenericWebhook("whatsapp", env("WHATSAPP_WEBHOOK_URL"), "WHATSAPP_WEBHOOK_SECRET", {
          to: whatsappId(input.recipient),
          phone: input.recipient,
          type: "text",
          body: input.body,
          text: input.body,
        });
      }
      return simulated("whatsapp");
    }
    case "sms": {
      if (env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM_NUMBER") || env("TWILIO_MESSAGING_SERVICE_SID"))) {
        return sendTwilio(envSenderConfig("twilio"), input);
      }
      if (env("BREVO_API_KEY")) return sendBrevo(envSenderConfig("brevo"), input);
      if (env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN")) return sendPushfy(envSenderConfig("pushfy"), input);
      if (env("SMS_WEBHOOK_URL")) {
        return sendGenericWebhook("sms", env("SMS_WEBHOOK_URL"), "SMS_WEBHOOK_SECRET", {
          to: normalizePhoneE164(input.recipient),
          phone: input.recipient,
          body: input.body,
          text: input.body,
        });
      }
      return simulated("sms");
    }
    case "telegram": {
      if (env("TELEGRAM_BOT_TOKEN")) return sendTelegramBot(envSenderConfig("telegram-bot"), input);
      return simulated("telegram");
    }
    case "voice": {
      if (
        (env("PUSHFY_API_TOKEN") || env("PUSHFY_TOKEN")) &&
        (env("PUSHFY_VOICE_AUDIO_NAME") || env("PUSHFY_AUDIO_NAME"))
      ) {
        return sendPushfy(envSenderConfig("pushfy-voice"), input, true);
      }
      return simulated("voice");
    }
  }
}

/**
 * Envia (ou simula) uma entrega. Nunca lança: erro vira { ok:false, error }.
 * `sender` = remetente resolvido para a empresa da campanha (connections.ts);
 * sem ele, cai no legado via .env/webhook/simulação.
 */
export async function sendCampaignMessage(
  input: ChannelSendInput,
  sender?: ResolvedSender | null,
): Promise<ChannelSendResult> {
  try {
    if (sender) return await sendViaSender(sender, input);
    return await sendLegacy(input);
  } catch (err) {
    return failure(input.channel, err);
  }
}
