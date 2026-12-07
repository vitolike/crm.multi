/**
 * Smoke test dos adapters de provedores (fetch mockado, sem rede e sem banco).
 *
 * Uso (após o fim da rodada de integração):  npx tsx scripts/smoke-providers.ts
 * Sai com codigo 1 se qualquer assertiva falhar.
 *
 * Cobre: crypto roundtrip das integrações, classificação de erro transitório,
 * normalização de telefone e o contrato HTTP (URL/header/payload) de
 * Resend, SES, Brevo, Twilio e Meta via sendCampaignMessage(input, sender).
 * SMTP fica de fora (nodemailer real tentaria conectar no host).
 * O fallback entre provedores é exercitado indiretamente via isTransientError.
 */

import { decryptSecret, encryptSecret, isEncrypted } from "../src/lib/integrations/crypto";
import {
  isTransientError,
  normalizePhoneE164,
  sendCampaignMessage,
  whatsappId,
} from "../src/lib/campaign-providers";

process.env.INTEGRATION_ENCRYPTION_KEY = "smoke-test-integration-key-0123456789abcdef";
process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:5432/crm_multi_smoke";
// Garante o caminho simulado: nada de credencial herdada do ambiente local.
for (const k of [
  "SMTP_HOST", "RESEND_API_KEY", "AWS_SES_ACCESS_KEY_ID", "EMAIL_WEBHOOK_URL",
  "TWILIO_ACCOUNT_SID", "BREVO_API_KEY", "SMS_WEBHOOK_URL",
  "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_WEBHOOK_URL", "TELEGRAM_BOT_TOKEN",
]) {
  delete process.env[k];
}

// O projeto nao e ESM (sem "type":"module"), entao tsx compila como CJS e
// top-level await falha — todo o smoke roda dentro de main().
async function main(): Promise<void> {
type Sender = { providerId: string; channel: "email" | "sms" | "whatsapp"; config: Record<string, string> };

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

/* ------------------------------------------------------------------ fetch mock */

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}
let calls: CapturedCall[] = [];
let handler: (call: CapturedCall) => Response;

function headerMap(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v, k) => (out[k.toLowerCase()] = v));
  } else if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k.toLowerCase()] = v;
  } else {
    for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v);
  }
  return out;
}

const mockFetch = async (input: URL | string | Request, init?: RequestInit): Promise<Response> => {
  const call: CapturedCall = {
    url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    method: init?.method ?? "GET",
    headers: headerMap(init?.headers),
    body: init?.body === undefined ? "" : String(init.body),
  };
  calls.push(call);
  return handler(call);
};
globalThis.fetch = mockFetch as typeof fetch;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function sendVia(sender: Sender, channel: Sender["channel"], recipient: string, body: string, subject?: string) {
  calls = [];
  return sendCampaignMessage({ channel, recipient, subject, body }, sender);
}

/* ------------------------------------------------------------------------ crypto */

{
  const plain = "segredo-de-teste-123";
  const enc = encryptSecret(plain);
  check("crypto: formato enc:v1", isEncrypted(enc), enc.slice(0, 20) + "...");
  let roundtrip = "";
  try {
    roundtrip = decryptSecret(enc);
  } catch (err) {
    roundtrip = `ERRO: ${err instanceof Error ? err.message : String(err)}`;
  }
  check("crypto: encrypt->decrypt roundtrip", roundtrip === plain, roundtrip === plain ? "" : roundtrip);
  check("crypto: IV aleatorio (ciphertexts distintos)", encryptSecret(plain) !== enc);
}

/* ------------------------------------------------------- erro transitorio/telefone */

check("transient: HTTP 503", isTransientError("HTTP 503 Service Unavailable"));
check("transient: HTTP 429", isTransientError("HTTP 429 Too Many Requests"));
check("transient: fetch failed (rede)", isTransientError("fetch failed"));
check("transient: HTTP 400 nao e transitorio", !isTransientError("HTTP 400 template nao aprovado"));
check("transient: HTTP 401 nao e transitorio", !isTransientError("HTTP 401 Unauthorized"));
check("transient: null nao e transitorio", !isTransientError(null));
check("telefone: BR sem DDI ganha +55", normalizePhoneE164("11999990001") === "+5511999990001");
check("telefone: whatsappId remove o +", whatsappId("+55 11 99999-0001") === "5511999990001");

/* ------------------------------------------------------------------------- Resend */

{
  handler = () => json(200, { id: "msg_resend_1" });
  const r = await sendVia(
    { providerId: "resend", channel: "email", config: { apiKey: "re_test_key", fromEmail: "contato@empresa.com", fromName: "Empresa" } },
    "email", "lead@exemplo.com", "Ola!", "Assunto teste",
  );
  const call = calls[0];
  check("resend: ok + id", r.ok && r.providerMessageId === "msg_resend_1", r.error ?? "");
  check("resend: URL", call?.url === "https://api.resend.com/emails", call?.url);
  check("resend: Authorization Bearer", call?.headers.authorization === "Bearer re_test_key");
  const payload = JSON.parse(call?.body || "{}") as Record<string, unknown>;
  check("resend: from com nome", payload.from === "Empresa <contato@empresa.com>", String(payload.from));
  check("resend: to/subject/text", Array.isArray(payload.to) && payload.to[0] === "lead@exemplo.com" && payload.subject === "Assunto teste" && payload.text === "Ola!");
}

{
  handler = () => json(401, { message: "API key invalid" });
  const r = await sendVia(
    { providerId: "resend", channel: "email", config: { apiKey: "re_bad", fromEmail: "contato@empresa.com" } },
    "email", "lead@exemplo.com", "Ola!",
  );
  check("resend 401: falha nao-transitoria", !r.ok && !isTransientError(r.error), r.error ?? "");
}

/* ---------------------------------------------------------------------------- SES */

{
  handler = () => json(200, { MessageId: "ses_msg_1" });
  const r = await sendVia(
    {
      providerId: "amazon-ses", channel: "email",
      config: { accessKeyId: "AKIATEST123", secretAccessKey: "secretTest", region: "sa-east-1", fromEmail: "contato@empresa.com" },
    },
    "email", "lead@exemplo.com", "Corpo SES", "Assunto SES",
  );
  const call = calls[0];
  check("ses: ok + MessageId", r.ok && r.providerMessageId === "ses_msg_1", r.error ?? "");
  check("ses: URL v2 outbound-emails", call?.url === "https://email.sa-east-1.amazonaws.com/v2/email/outbound-emails", call?.url);
  const auth = call?.headers.authorization ?? "";
  check(
    "ses: Authorization SigV4",
    auth.startsWith("AWS4-HMAC-SHA256 Credential=AKIATEST123/") && auth.includes("/sa-east-1/ses/aws4_request") && auth.includes("SignedHeaders="),
    auth.slice(0, 60) + "...",
  );
  const payload = JSON.parse(call?.body || "{}") as { FromEmailAddress?: string; Destination?: { ToAddresses?: string[] } };
  check("ses: payload From/Destination", payload.FromEmailAddress === "contato@empresa.com" && payload.Destination?.ToAddresses?.[0] === "lead@exemplo.com");
}

/* --------------------------------------------------------------------------- Brevo */

{
  handler = () => json(201, { messageId: 1511882900176220, reference: "ref-1" });
  const r = await sendVia(
    { providerId: "brevo", channel: "sms", config: { apiKey: "xkeysib-test", senderId: "EMPRESA" } },
    "sms", "+5511999990001", "Seu codigo: 123456",
  );
  const call = calls[0];
  check("brevo: ok", r.ok, r.error ?? "");
  // Endpoint atual: POST /v3/transactionalSMS/send — o antigo /sms foi
  // deprecado pelo changelog Brevo de 2025-05-01 (segue operacional, mas legado).
  check("brevo: URL atual /v3/transactionalSMS/send", call?.url === "https://api.brevo.com/v3/transactionalSMS/send", call?.url);
  check("brevo: header api-key", call?.headers["api-key"] === "xkeysib-test");
  const payload = JSON.parse(call?.body || "{}") as Record<string, unknown>;
  check("brevo: sender/recipient/content", payload.sender === "EMPRESA" && payload.recipient === "+5511999990001" && payload.content === "Seu codigo: 123456");
  check("brevo: messageId vira providerMessageId", r.providerMessageId === "1511882900176220", String(r.providerMessageId));
}

/* --------------------------------------------------------------------------- Twilio */

{
  handler = () => json(201, { sid: "SM123abc" });
  const r = await sendVia(
    {
      providerId: "twilio", channel: "sms",
      config: { accountSid: "ACtest123", authToken: "tok123", fromNumber: "+5511000000000" },
    },
    "sms", "11999990001", "SMS teste",
  );
  const call = calls[0];
  check("twilio: ok + sid", r.ok && r.providerMessageId === "SM123abc", r.error ?? "");
  check("twilio: URL Messages.json", call?.url === "https://api.twilio.com/2010-04-01/Accounts/ACtest123/Messages.json", call?.url);
  check("twilio: Basic auth", call?.headers.authorization === `Basic ${Buffer.from("ACtest123:tok123").toString("base64")}`);
  check("twilio: form To/From/Body", call?.body.includes("To=%2B5511999990001") && call?.body.includes("From=%2B5511000000000") && call?.body.includes("Body=SMS+teste"), call?.body);
}

/* ------------------------------------------------------------------------------ Meta */

{
  handler = () => json(200, { messages: [{ id: "wamid.1" }] });
  const r = await sendVia(
    {
      providerId: "whatsapp-meta", channel: "whatsapp",
      config: { accessToken: "meta-token-test", phoneNumberId: "1234567890", apiVersion: "v21.0" },
    },
    "whatsapp", "+55 11 99999-0001", "Oi! Tudo bem?",
  );
  const call = calls[0];
  check("meta: ok + wamid", r.ok && r.providerMessageId === "wamid.1", r.error ?? "");
  check("meta: URL graph messages", call?.url === "https://graph.facebook.com/v21.0/1234567890/messages", call?.url);
  check("meta: Bearer token", call?.headers.authorization === "Bearer meta-token-test");
  const payload = JSON.parse(call?.body || "{}") as { to?: string; type?: string; text?: { body?: string } };
  check("meta: to sem +, type text", payload.to === "5511999990001" && payload.type === "text" && payload.text?.body === "Oi! Tudo bem?");
}

{
  handler = () => json(400, { error: { message: "(#132000) Template not found" } });
  const r = await sendVia(
    {
      providerId: "whatsapp-meta", channel: "whatsapp",
      config: { accessToken: "meta-token-test", phoneNumberId: "1234567890" },
    },
    "whatsapp", "+5511999990001", "Oi!",
  );
  check("meta 400: falha nao-transitoria (sem fallback)", !r.ok && !isTransientError(r.error), r.error ?? "");
}

/* ------------------------------------------------------------------------- simulado */

{
  const r = await sendCampaignMessage({ channel: "sms", recipient: "+5511999990001", body: "sem provedor" }, null);
  check("simulado: sem credencial -> simulated", r.ok && r.simulated === true && r.provider === "simulado:sms", r.provider);
}

/* ----------------------------------------------------------------------------- resumo */

console.log(failures === 0 ? "\nSMOKE OK — todos os adapters conforme o contrato esperado." : `\nSMOKE FALHOU — ${failures} assertiva(s).`);
process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
