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
      case "pushfy":
      case "pushfy-voice": {
        if (!config.apiToken?.trim()) {
          return { ok: false, message: "Informe o token de API da Pushfy." };
        }
        if (providerId === "pushfy-voice" && !config.audioName?.trim()) {
          return { ok: false, message: "Informe o nome do áudio (audioName) já cadastrado na Pushfy." };
        }
        // GET /balance prova o token sem enviar mensagem (401 se inválido).
        const r = await http("https://portal.pushfy.com/balance", {
          headers: { Authorization: `Bearer ${config.apiToken.trim()}`, accept: "application/json" },
        });
        if (r.status !== 200) {
          return { ok: false, message: `Pushfy rejeitou o token (${providerError(r.json, r.text, r.status)}).` };
        }
        const channels = r.json?.channels as { sms?: unknown } | undefined;
        const saldo =
          (typeof channels?.sms === "number" ? channels.sms : undefined) ??
          (typeof r.json?.saldo === "string" && r.json.saldo ? r.json.saldo : undefined) ??
          (typeof r.json?.balance === "number" ? r.json.balance : undefined);
        return {
          ok: true,
          message:
            providerId === "pushfy-voice"
              ? saldo != null
                ? `Token aceito pela Pushfy (voz) — saldo: ${saldo}.`
                : "Token aceito pela Pushfy (voz)."
              : saldo != null
                ? `Token aceito pela Pushfy — saldo SMS: ${saldo}.`
                : "Token aceito pela Pushfy.",
        };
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
      case "facebook": {
        const version = config.apiVersion || "v21.0";
        const r = await http(
          `https://graph.facebook.com/${version}/${encodeURIComponent(config.pageId)}?fields=name,id`,
          { headers: { Authorization: `Bearer ${config.accessToken}` } },
        );
        if (r.status !== 200) {
          return { ok: false, message: `Meta rejeitou o token/página (${providerError(r.json, r.text, r.status)}).` };
        }
        const name = typeof r.json?.name === "string" && r.json.name ? ` "${r.json.name}"` : "";
        return { ok: true, message: `Token aceito pela Meta — Página${name} confirmada.` };
      }
      case "instagram": {
        const version = config.apiVersion || "v21.0";
        const r = await http(
          `https://graph.facebook.com/${version}/${encodeURIComponent(config.accountId)}?fields=id,username`,
          { headers: { Authorization: `Bearer ${config.accessToken}` } },
        );
        if (r.status !== 200) {
          return { ok: false, message: `Meta rejeitou o token/conta (${providerError(r.json, r.text, r.status)}).` };
        }
        const username = typeof r.json?.username === "string" && r.json.username ? ` @${r.json.username}` : "";
        return { ok: true, message: `Token aceito pela Meta — conta do Instagram${username} confirmada.` };
      }
      case "snapchat": {
        const r = await http("https://adsapi.snapchat.com/v1/me", {
          headers: { Authorization: `Bearer ${config.accessToken}` },
        });
        return r.status === 200
          ? { ok: true, message: "Token aceito pelo Snapchat (conta confirmada na Marketing API)." }
          : { ok: false, message: `Snapchat rejeitou o token (${providerError(r.json, r.text, r.status)}).` };
      }
      case "tiktok": {
        const r = await http("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", {
          headers: { Authorization: `Bearer ${config.accessToken}` },
        });
        const user = (r.json?.data as { user?: { open_id?: string; display_name?: string } } | undefined)?.user;
        if (r.status !== 200 || !user) {
          return { ok: false, message: `TikTok rejeitou o token (${providerError(r.json, r.text, r.status)}).` };
        }
        if (config.openId?.trim() && user.open_id && config.openId.trim() !== user.open_id) {
          return { ok: false, message: "TikTok aceitou o token, mas o Open ID informado pertence a outro perfil." };
        }
        const name = user.display_name ? ` (${user.display_name})` : "";
        return { ok: true, message: `Token aceito pelo TikTok — perfil${name} confirmado.` };
      }
      case "twitter-x": {
        // Token de usuário (publicação): /users/me com contexto de usuário prova-o diretamente.
        if (config.userAccessToken?.trim()) {
          const r = await http("https://api.twitter.com/2/users/me", {
            headers: { Authorization: `Bearer ${config.userAccessToken.trim()}` },
          });
          if (r.status !== 200) {
            return { ok: false, message: `X rejeitou o token de usuário p/ publicar (${providerError(r.json, r.text, r.status)}). Confira o escopo tweet.write.` };
          }
          const data = r.json?.data as { username?: string } | undefined;
          return { ok: true, message: `Token de usuário aceito pelo X${data?.username ? ` (@${data.username})` : ""} — publicação liberada.` };
        }
        const username = config.username?.trim().replace(/^@/, "");
        if (username) {
          const r = await http(`https://api.twitter.com/2/users/by/username/${encodeURIComponent(username)}`, {
            headers: { Authorization: `Bearer ${config.bearerToken}` },
          });
          if (r.status !== 200) {
            return { ok: false, message: `X rejeitou o token ou o @ informado (${providerError(r.json, r.text, r.status)}).` };
          }
          const data = r.json?.data as { name?: string; username?: string } | undefined;
          const label = data?.name ? ` "${data.name}"` : data?.username ? ` @${data.username}` : "";
          return { ok: true, message: `Bearer Token aceito pelo X — conta${label} confirmada.` };
        }
        const r = await http("https://api.twitter.com/2/users/me", {
          headers: { Authorization: `Bearer ${config.bearerToken}` },
        });
        if (r.status === 200) {
          const data = r.json?.data as { username?: string } | undefined;
          return { ok: true, message: `Bearer Token aceito pelo X${data?.username ? ` (@${data.username})` : ""}.` };
        }
        // Bearer só-de-app é válido mas não tem contexto de usuário (403 em /users/me);
        // 401 é token inválido. Com @ informado, quem confirma é a consulta ao perfil.
        if (r.status === 403) {
          return { ok: true, message: "X aceitou o Bearer Token (403 sem contexto de usuário em /users/me) — informe o @ da conta para validar o perfil." };
        }
        return { ok: false, message: `X rejeitou o Bearer Token (${providerError(r.json, r.text, r.status)}).` };
      }
      case "zapier":
      case "n8n": {
        const label = providerId === "zapier" ? "Zapier" : "n8n";
        let url: URL;
        try {
          url = new URL(config.webhookUrl ?? "");
        } catch {
          return { ok: false, message: `Informe uma URL de Webhook válida para o ${label}.` };
        }
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          return { ok: false, message: `A URL do ${label} precisa ser http(s).` };
        }
        const r = await http(config.webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(providerId === "n8n" && config.authToken?.trim()
              ? { Authorization: `Bearer ${config.authToken.trim()}` }
              : {}),
          },
          body: JSON.stringify({
            source: "crm-multi",
            provider: providerId,
            event: "integration.test",
            test: true,
            timestamp: new Date().toISOString(),
          }),
        });
        return r.status >= 200 && r.status < 300
          ? { ok: true, message: `Evento de teste aceito pelo ${label} (HTTP ${r.status}).` }
          : { ok: false, message: `${label} rejeitou o evento de teste (${providerError(r.json, r.text, r.status)}). Confira se o fluxo está ativo e a URL está correta.` };
      }
      default:
        return { ok: false, message: "Provedor desconhecido." };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Não foi possível contatar o provedor: ${message.slice(0, 220)}` };
  }
}
