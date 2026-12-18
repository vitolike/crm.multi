/**
 * Push real (FCM HTTP v1 + APNs HTTP/2) para o canal `push` do iGaming —
 * spec v2, canal 3 (Notificações Push Web & Mobile). Sem dependências:
 * JWT assinado com node:crypto (RS256 p/ service account FCM, ES256 p/ .p8
 * da APNs) e fetch nativo.
 *
 * Configuração por ambiente (opcional — sem credencial o canal roda
 * SIMULADO, como os demais canais do CRM Multi):
 *
 *   FCM_PROJECT_ID            id do projeto Firebase
 *   FCM_SERVICE_ACCOUNT_JSON  JSON completo da service account (ou
 *                             FCM_SERVICE_ACCOUNT_FILE apontando pro arquivo)
 *
 *   APNS_TEAM_ID              Team ID da Apple
 *   APNS_KEY_ID               ID da chave AuthKey (.p8)
 *   APNS_PRIVATE_KEY          conteúdo do .p8 (ou APNS_PRIVATE_KEY_FILE)
 *   APNS_TOPIC                bundle id (ex.: com.operador.app); padrão = APNS_TOPIC
 *   APNS_USE_SANDBOX=true     usa api.sandbox.push.apple.com
 *
 * Token do dispositivo: `attributes.push_token` do jogador, ou
 * `attributes.push_tokens = { fcm: "...", apns: "..." }` (platform explícita).
 */

import { createSign, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Ctx } from "./domain";

export interface PushSendInput {
  /** Token do dispositivo (já resolvido pelo chamador). */
  token?: string | null;
  /** "fcm" | "apns" | "auto" (auto: decide pelo formato do token/ambiente). */
  platform?: "fcm" | "apns" | "auto";
  title: string;
  body: string;
  imageUrl?: string;
  deepLink?: string;
  data?: Ctx;
}

export interface PushSendResult {
  ok: boolean;
  simulated: boolean;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
}

const simulated = (error: string | null = null): PushSendResult =>
  ({ ok: true, simulated: true, provider: "simulado:push", providerMessageId: null, error });

const failure = (error: string): PushSendResult =>
  ({ ok: false, simulated: false, provider: "push", providerMessageId: null, error });

const env = (name: string): string => (process.env[name] ?? "").trim();

const b64url = (input: Buffer | string) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/* ------------------------------------------------------------------- FCM */

let fcmTokenCache: { token: string; expiresAt: number } | null = null;

function fcmServiceAccount(): Ctx | null {
  const inline = env("FCM_SERVICE_ACCOUNT_JSON");
  if (inline) {
    try { return JSON.parse(inline) as Ctx; } catch { return null; }
  }
  const file = env("FCM_SERVICE_ACCOUNT_FILE");
  if (file) {
    try { return JSON.parse(readFileSync(file, "utf8")) as Ctx; } catch { return null; }
  }
  return null;
}

function signedJwt_RS256(claims: Ctx, privateKeyPem: string): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify(claims));
  const data = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(data);
  return `${data}.${signer.sign(privateKeyPem).toString("base64url")}`;
}

async function fcmAccessToken(): Promise<string | null> {
  if (fcmTokenCache && fcmTokenCache.expiresAt > Date.now() + 60000) return fcmTokenCache.token;
  const sa = fcmServiceAccount();
  const projectId = env("FCM_PROJECT_ID");
  if (!sa || !projectId || typeof sa.private_key !== "string" || typeof sa.client_email !== "string") {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  const jwt = signedJwt_RS256({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now - 30,
    exp: now + 3600,
  }, sa.private_key.replace(/\\n/g, "\n"));
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
    });
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!res.ok || !json.access_token) return null;
    fcmTokenCache = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return fcmTokenCache.token;
  } catch {
    return null;
  }
}

async function sendFcm(input: PushSendInput): Promise<PushSendResult> {
  const projectId = env("FCM_PROJECT_ID");
  if (!projectId || !fcmServiceAccount()) return simulated();
  if (!input.token) return failure("push: token FCM ausente (attributes.push_token)");
  const accessToken = await fcmAccessToken();
  if (!accessToken) return failure("push FCM: falha ao obter access token (verifique FCM_SERVICE_ACCOUNT_*)");
  const notification: Ctx = { title: input.title, body: input.body };
  if (input.imageUrl) notification.image = input.imageUrl;
  const message: Ctx = {
    token: input.token,
    notification,
    ...(input.deepLink ? { android: { link: input.deepLink }, apns: { payload: { aps: { alert: notification, "mutable-content": 1 } } } } : {}),
    ...(input.data ? { data: Object.fromEntries(Object.entries(input.data).map(([k, v]) => [k, String(v)])) } : {}),
  };
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const json = (await res.json().catch(() => ({}))) as { name?: string; error?: { message?: string } };
    if (!res.ok) return failure(`push FCM: ${json.error?.message ?? `HTTP ${res.status}`}`);
    return { ok: true, simulated: false, provider: "fcm", providerMessageId: json.name ?? null, error: null };
  } catch (err) {
    return failure(`push FCM: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ------------------------------------------------------------------ APNs */

let apnsTokenCache: { token: string; expiresAt: number } | null = null;

function apnsPrivateKey(): string | null {
  const inline = env("APNS_PRIVATE_KEY");
  if (inline) return inline.replace(/\\n/g, "\n");
  const file = env("APNS_PRIVATE_KEY_FILE");
  if (file) {
    try { return readFileSync(file, "utf8"); } catch { return null; }
  }
  return null;
}

function signedJwt_ES256(claims: Ctx, keyPem: string, keyId: string, teamId: string): string | null {
  const header = b64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = b64url(JSON.stringify(claims));
  const data = `${header}.${payload}`;
  try {
    const signature = createSign("sha256");
    signature.update(data);
    // APNs exige assinatura IEEE-P1363 (r||s), não DER
    const sig = signature.sign({ key: keyPem, dsaEncoding: "ieee-p1363" }) as Buffer;
    return `${data}.${sig.toString("base64url")}`;
  } catch {
    return null;
  }
}

async function apnsProviderToken(): Promise<string | null> {
  if (apnsTokenCache && apnsTokenCache.expiresAt > Date.now() + 60000) return apnsTokenCache.token;
  const teamId = env("APNS_TEAM_ID");
  const keyId = env("APNS_KEY_ID");
  const keyPem = apnsPrivateKey();
  if (!teamId || !keyId || !keyPem) return null;
  const now = Math.floor(Date.now() / 1000);
  const jwt = signedJwt_ES256({ iss: teamId, iat: now - 30, exp: now + 3600 }, keyPem, keyId, teamId);
  if (!jwt) return null;
  apnsTokenCache = { token: jwt, expiresAt: (now + 3000) * 1000 }; // JWT APNs vale até 1h; renova antes
  return apnsTokenCache.token;
}

async function sendApns(input: PushSendInput): Promise<PushSendResult> {
  const teamId = env("APNS_TEAM_ID");
  const keyId = env("APNS_KEY_ID");
  if (!teamId || !keyId || !apnsPrivateKey()) return simulated();
  if (!input.token) return failure("push: token APNs ausente (attributes.push_token)");
  const providerToken = await apnsProviderToken();
  if (!providerToken) return failure("push APNs: falha ao assinar provider token (verifique APNS_PRIVATE_KEY)");
  const host = env("APNS_USE_SANDBOX") === "true" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  const topic = env("APNS_TOPIC") || "com.operador.app";
  const aps: Ctx = { alert: { title: input.title, body: input.body } };
  if (input.deepLink) aps.mutable_content = 1;
  const payload: Ctx = {
    aps,
    ...(input.data ? Object.fromEntries(Object.entries(input.data).map(([k, v]) => [k, String(v)])) : {}),
    ...(input.deepLink ? { url: input.deepLink } : {}),
  };
  try {
    const res = await fetch(`https://${host}/3/device/${input.token}`, {
      method: "POST",
      headers: {
        Authorization: `bearer ${providerToken}`,
        "apns-push-type": "alert",
        "apns-topic": topic,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      return { ok: true, simulated: false, provider: "apns", providerMessageId: res.headers.get("apns-id"), error: null };
    }
    const json = (await res.json().catch(() => ({}))) as { reason?: string };
    return failure(`push APNs: ${json.reason ?? `HTTP ${res.status}`}`);
  } catch (err) {
    return failure(`push APNs: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ------------------------------------------------------------------ face */

export function pushConfigured(): { fcm: boolean; apns: boolean } {
  return {
    fcm: Boolean(env("FCM_PROJECT_ID") && fcmServiceAccount()),
    apns: Boolean(env("APNS_TEAM_ID") && env("APNS_KEY_ID") && apnsPrivateKey()),
  };
}

/**
 * Envia push no dispositivo do jogador. Nunca lança: erro vira
 * { ok:false, error }. Sem credencial configurada → simulado (ok:true).
 */
export async function sendPushNotification(input: PushSendInput): Promise<PushSendResult> {
  const platform = input.platform ?? "auto";
  if (platform === "apns") return sendApns(input);
  if (platform === "fcm") return sendFcm(input);
  const cfg = pushConfigured();
  if (cfg.fcm && !cfg.apns) return sendFcm(input);
  if (cfg.apns && !cfg.fcm) return sendApns(input);
  if (cfg.fcm && cfg.apns) {
    // ambos configurados: token parece APNs (200 hex chars) → APNs, senão FCM
    const looksApns = Boolean(input.token && /^[0-a-f]{64,128}$/i.test(input.token));
    return looksApns ? sendApns(input) : sendFcm(input);
  }
  return simulated();
}

/** Hash estável do token p/ logs (nunca logar token completo). */
export function pushTokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 12);
}