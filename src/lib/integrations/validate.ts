import { sesRequest } from "./ses";

/**
 * Validação ao vivo de credenciais contra a API de cada provedor.
 * Retorna { ok, message } com mensagem pronta para exibir no wizard —
 * nunca lança. Config = valores já descriptografados (server-only).
 */

export interface ValidationResult {
  ok: boolean;
  message: string;
}

const TIMEOUT = 15_000;

async function http(
  url: string,
  init: RequestInit,
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function providerError(json: Record<string, unknown> | null, text: string, status: number): string {
  const msg =
    (typeof json?.message === "string" && json.message) ||
    (typeof json?.error === "string" && json.error) ||
    (json?.error && typeof json.error === "object" && typeof (json.error as { message?: unknown }).message === "string"
      ? (json.error as { message: string }).message
      : "") ||
    text.slice(0, 220);
  return `HTTP ${status}${msg ? ` — ${msg}` : ""}`;
}

export async function validateProviderCredentials(
  providerId: string,
  config: Record<string, string>,
): Promise<ValidationResult> {
  try {
    switch (providerId) {
      case "resend": {
        const r = await http("https://api.resend.com/domains", {
          headers: { Authorization: `Bearer ${config.apiKey}` },
        });
        if (r.status === 200) return { ok: true, message: "Chave aceita pelo Resend." };
        // Chave só de envio pode não ter permissão de leitura de domínios (403):
        // a credencial tende a estar certa; quem confirma é o primeiro envio.
        if (r.status === 403) {
          return { ok: true, message: "Resend aceitou a chave, mas ela não pode listar domínios (403) — vale para envio; confirme o remetente na lista de domínios." };
        }
        return { ok: false, message: `Resend rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "amazon-ses": {
        const r = await sesRequest(
          { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, region: config.region || "us-east-1" },
          "GET",
          "/v2/email/account",
        );
        if (r.status !== 200) {
          return { ok: false, message: `SES rejeitou as credenciais (${providerError(r.json, r.text, r.status)}). Confira a chave, a região e se o envio está fora do sandbox.` };
        }
        const sendingEnabled = r.json?.SendingEnabled === true;
        return {
          ok: true,
          message: sendingEnabled
            ? "Credenciais aceitas pelo SES (envio liberado nesta região)."
            : "Credenciais aceitas, mas o envio está em modo sandbox nesta região — solicite produção no console do SES.",
        };
      }
      case "smtp": {
        const nodemailer = (await import("nodemailer")).default;
        const port = Number(config.port || "587");
        const transport = nodemailer.createTransport({
          host: config.host,
          port,
          secure: config.secure === "tls" || port === 465,
          auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
        });
        await transport.verify();
        return { ok: true, message: "Servidor SMTP aceitou a conexão e o login." };
      }
      case "brevo": {
        const r = await http("https://api.brevo.com/v3/account", {
          headers: { "api-key": config.apiKey, accept: "application/json" },
        });
        return r.status === 200
          ? { ok: true, message: "Chave aceita pela Brevo." }
          : { ok: false, message: `Brevo rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "twilio": {
        if (!config.fromNumber?.trim() && !config.messagingServiceSid?.trim()) {
          return { ok: false, message: "Informe um número remetente Twilio ou um Messaging Service SID." };
        }
        const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64");
        const r = await http(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}.json`,
          { headers: { Authorization: `Basic ${auth}` } },
        );
        return r.status === 200
          ? { ok: true, message: "Credenciais aceitas pela Twilio." }
          : { ok: false, message: `Twilio rejeitou as credenciais (${providerError(r.json, r.text, r.status)}).` };
      }
      case "whatsapp-meta": {
        const version = config.apiVersion || "v21.0";
        const r = await http(
          `https://graph.facebook.com/${version}/${encodeURIComponent(config.phoneNumberId)}?fields=display_phone_number,verified_name`,
          { headers: { Authorization: `Bearer ${config.accessToken}` } },
        );
        return r.status === 200
          ? { ok: true, message: "Token aceito pela Meta para este número." }
          : { ok: false, message: `Meta rejeitou o token/número (${providerError(r.json, r.text, r.status)}).` };
      }
      case "telegram-bot": {
        const r = await http(`https://api.telegram.org/bot${config.botToken}/getMe`, {});
        const bot = r.json?.result as { username?: string } | undefined;
        return r.status === 200 && r.json?.ok === true
          ? { ok: true, message: `Bot @${bot?.username ?? "?"} confirmado.` }
          : { ok: false, message: `Telegram rejeitou o token (${providerError(r.json, r.text, r.status)}).` };
      }
      case "openai": {
        const r = await http("https://api.openai.com/v1/models", {
          headers: { Authorization: `Bearer ${config.apiKey}` },
        });
        return r.status === 200
          ? { ok: true, message: "Chave aceita pela OpenAI." }
          : { ok: false, message: `OpenAI rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "anthropic": {
        const r = await http("https://api.anthropic.com/v1/models", {
          headers: { "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" },
        });
        return r.status === 200
          ? { ok: true, message: "Chave aceita pela Anthropic." }
          : { ok: false, message: `Anthropic rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "openrouter": {
        const r = await http("https://openrouter.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${config.apiKey}` },
        });
        return r.status === 200
          ? { ok: true, message: "Chave aceita pelo OpenRouter." }
          : { ok: false, message: `OpenRouter rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "xai": {
        const r = await http("https://api.x.ai/v1/models", {
          headers: { Authorization: `Bearer ${config.apiKey}` },
        });
        return r.status === 200
          ? { ok: true, message: "Chave aceita pela xAI." }
          : { ok: false, message: `xAI rejeitou a chave (${providerError(r.json, r.text, r.status)}).` };
      }
      case "baidu-ernie": {
        if (!config.apiKey?.trim() || !config.secretKey?.trim()) {
          return { ok: false, message: "Informe API Key e Secret Key da Baidu." };
        }
        const params = new URLSearchParams({
          grant_type: "client_credentials",
          client_id: config.apiKey,
          client_secret: config.secretKey,
        });
        const r = await http(`https://aip.baidubce.com/oauth/2.0/token?${params.toString()}`, { method: "POST" });
        return r.status === 200 && typeof r.json?.access_token === "string"
          ? { ok: true, message: "Credenciais aceitas pela Baidu (access_token emitido)." }
          : { ok: false, message: `Baidu rejeitou as credenciais (${providerError(r.json, r.text, r.status)}).` };
      }
      default:
        return { ok: false, message: "Provedor desconhecido." };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Não foi possível contatar o provedor: ${message.slice(0, 220)}` };
  }
}
