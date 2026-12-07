import { AppError, unprocessable } from "../errors";
import { resolveSenders, type ResolvedSender } from "./connections";

/**
 * Publicação em redes sociais da empresa (Facebook, Instagram, TikTok, X).
 *
 * Uma chamada publica em UM provedor (o conectado pela empresa — banco ou
 * .env). Snapchat fica fora: a Marketing API não tem publicação orgânica.
 *
 * Limites/formatos por rede (v1):
 *  - Facebook: texto (`/{page}/feed`), imagem (`media_url` → `/photos`) ou
 *    vídeo (`video_url` → `/videos`, URL pública direta).
 *  - Instagram: imagem com legenda — exige `media_url` pública (cria o
 *    container e publica em seguida; vídeos/Reels ficam para depois).
 *  - TikTok: vídeo via Content Posting API com `source=PULL_FROM_URL` —
 *    exige `video_url` pública; `text` vira o título. `privacyLevel`
 *    padrão SELF_ONLY (apps não auditados só podem postar privado).
 *  - X: tweet de texto — exige token de usuário OAuth2 (`tweet.write`);
 *    o Bearer de app sozinho recebe 403 do X. Máx. 280 caracteres.
 *
 * Erros de configuração/entrada → AppError 422 (mensagem pronta p/ API).
 * Erro do provedor → AppError 502 com a mensagem dele (truncada, sem token).
 */

export const SOCIAL_PUBLISH_PROVIDERS = ["facebook", "instagram", "tiktok", "twitter-x"] as const;
export type SocialPublishProviderId = (typeof SOCIAL_PUBLISH_PROVIDERS)[number];

export const TIKTOK_PRIVACY_LEVELS = [
  "SELF_ONLY",
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
] as const;
export type TikTokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number];

export interface SocialPublishInput {
  text: string;
  /** imagem pública (Facebook/Instagram) */
  mediaUrl?: string | null;
  /** vídeo público (Facebook/TikTok) */
  videoUrl?: string | null;
  /** link anexado (somente Facebook feed) */
  linkUrl?: string | null;
  /** somente TikTok; padrão SELF_ONLY */
  privacyLevel?: TikTokPrivacyLevel | null;
}

export interface SocialPublishResult {
  provider: SocialPublishProviderId;
  /** published = post no ar · processing = TikTok aceitou e processa em fila */
  status: "published" | "processing";
  providerPostId: string | null;
  url: string | null;
}

const TIMEOUT_MS = 30_000;

type Cfg = Record<string, string>;

interface HttpResult {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
}

async function http(url: string, init: RequestInit): Promise<HttpResult> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

/** Mensagem de erro do provedor a partir dos formatos FB/IG, X e TikTok. */
function providerMessage(r: HttpResult): string {
  const j = r.json;
  const errObj = j?.error && typeof j.error === "object" ? (j.error as Record<string, unknown>) : null;
  const fromErrors = Array.isArray(j?.errors)
    ? (j.errors as Array<{ message?: unknown }>)[0]?.message
    : undefined;
  const msg =
    (typeof errObj?.message === "string" && errObj.message) ||
    (typeof fromErrors === "string" && fromErrors) ||
    (typeof j?.detail === "string" && j.detail) ||
    (typeof j?.title === "string" && j.title) ||
    (typeof j?.message === "string" && j.message) ||
    r.text.slice(0, 220);
  return `HTTP ${r.status}${msg ? ` — ${msg}` : ""}`.slice(0, 500);
}

function providerFailure(provider: string, r: HttpResult): AppError {
  return new AppError(502, "provider_error", `${provider} recusou a publicação (${providerMessage(r)}).`);
}

function requireConfig(provider: SocialPublishProviderId, cfg: Cfg, keys: string[], label: string): void {
  for (const key of keys) {
    if (!cfg[key]?.trim()) {
      throw unprocessable(`Configuração incompleta de ${label}: falta ${key}. Reconecte a integração.`);
    }
  }
}

function metaVersion(cfg: Cfg): string {
  return cfg.apiVersion?.trim() || "v21.0";
}

/* ------------------------------------------------------------- Facebook */

async function publishFacebook(cfg: Cfg, input: SocialPublishInput): Promise<SocialPublishResult> {
  requireConfig("facebook", cfg, ["accessToken", "pageId"], "Facebook");
  const version = metaVersion(cfg);
  const pageId = cfg.pageId.trim();
  const auth = bearer(cfg.accessToken.trim());
  let endpoint: string;
  let body: Record<string, unknown>;
  if (input.videoUrl) {
    endpoint = `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/videos`;
    body = { file_url: input.videoUrl, description: input.text };
  } else if (input.mediaUrl) {
    endpoint = `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/photos`;
    body = { url: input.mediaUrl, caption: input.text };
  } else {
    endpoint = `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/feed`;
    body = { message: input.text, ...(input.linkUrl ? { link: input.linkUrl } : {}) };
  }
  const r = await http(endpoint, { method: "POST", headers: auth, body: JSON.stringify(body) });
  if (r.status < 200 || r.status >= 300) throw providerFailure("Facebook", r);
  const postId = (typeof r.json?.post_id === "string" && r.json.post_id) || (typeof r.json?.id === "string" && r.json.id) || null;
  let url: string | null = null;
  if (postId && postId.includes("_")) {
    url = `https://www.facebook.com/${pageId}/posts/${postId.split("_")[1]}`;
  }
  return { provider: "facebook", status: "published", providerPostId: postId, url };
}

/* ------------------------------------------------------------ Instagram */

async function publishInstagram(cfg: Cfg, input: SocialPublishInput): Promise<SocialPublishResult> {
  requireConfig("instagram", cfg, ["accessToken", "accountId"], "Instagram");
  if (!input.mediaUrl) {
    throw unprocessable("Instagram exige media_url (imagem pública) — vídeos/Reels ainda não são suportados.");
  }
  const version = metaVersion(cfg);
  const accountId = cfg.accountId.trim();
  const auth = bearer(cfg.accessToken.trim());
  const created = await http(`https://graph.facebook.com/${version}/${encodeURIComponent(accountId)}/media`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ image_url: input.mediaUrl, caption: input.text }),
  });
  if (created.status < 200 || created.status >= 300) throw providerFailure("Instagram", created);
  const creationId = typeof created.json?.id === "string" ? created.json.id : null;
  if (!creationId) throw new AppError(502, "provider_error", "Instagram não retornou o creation_id do container.");
  const published = await http(`https://graph.facebook.com/${version}/${encodeURIComponent(accountId)}/media_publish`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ creation_id: creationId }),
  });
  if (published.status < 200 || published.status >= 300) throw providerFailure("Instagram", published);
  const postId = typeof published.json?.id === "string" ? published.json.id : null;
  // Permalink é best-effort: post já publicado não volta por causa dele.
  let url: string | null = null;
  if (postId) {
    const perm = await http(
      `https://graph.facebook.com/${version}/${encodeURIComponent(postId)}?fields=permalink`,
      { headers: auth },
    ).catch(() => null);
    if (perm && perm.status === 200 && typeof perm.json?.permalink === "string") url = perm.json.permalink;
  }
  return { provider: "instagram", status: "published", providerPostId: postId, url };
}

/* --------------------------------------------------------------- TikTok */

async function publishTiktok(cfg: Cfg, input: SocialPublishInput): Promise<SocialPublishResult> {
  requireConfig("tiktok", cfg, ["accessToken"], "TikTok");
  if (!input.videoUrl) {
    throw unprocessable("TikTok exige video_url (vídeo público; o texto vira o título).");
  }
  const r = await http("https://open.tiktokapis.com/v2/post/publish/video/init/", {
    method: "POST",
    headers: {
      ...bearer(cfg.accessToken.trim()),
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: {
        title: input.text,
        privacy_level: input.privacyLevel ?? "SELF_ONLY",
      },
      source_info: { source: "PULL_FROM_URL", video_url: input.videoUrl },
    }),
  });
  const tiktokError = r.json?.error as { code?: unknown; message?: unknown } | undefined;
  if (r.status < 200 || r.status >= 300 || (tiktokError && tiktokError.code !== "ok")) {
    throw providerFailure("TikTok", r);
  }
  const data = r.json?.data as { publish_id?: unknown } | undefined;
  return {
    provider: "tiktok",
    status: "processing",
    providerPostId: typeof data?.publish_id === "string" ? data.publish_id : null,
    url: null,
  };
}

/* -------------------------------------------------------------------- X */

async function publishX(cfg: Cfg, input: SocialPublishInput): Promise<SocialPublishResult> {
  const userToken = cfg.userAccessToken?.trim();
  if (!userToken) {
    throw unprocessable(
      "X exige o token de usuário OAuth2 (tweet.write) para publicar — o Bearer de app sozinho não posta. Configure-o na integração do X.",
    );
  }
  if (input.text.length > 280) {
    throw unprocessable(`Tweet excede 280 caracteres (${input.text.length}). Encurte o texto.`);
  }
  const r = await http("https://api.twitter.com/2/tweets", {
    method: "POST",
    headers: bearer(userToken),
    body: JSON.stringify({ text: input.text }),
  });
  if (r.status < 200 || r.status >= 300) throw providerFailure("X", r);
  const data = r.json?.data as { id?: unknown } | undefined;
  const postId = typeof data?.id === "string" ? data.id : null;
  const username = cfg.username?.trim().replace(/^@/, "");
  return {
    provider: "twitter-x",
    status: "published",
    providerPostId: postId,
    url: postId ? `https://x.com/${username || "i"}/status/${postId}` : null,
  };
}

/* --------------------------------------------------------------- entrada */

const PUBLISHERS: Record<SocialPublishProviderId, (cfg: Cfg, input: SocialPublishInput) => Promise<SocialPublishResult>> = {
  facebook: publishFacebook,
  instagram: publishInstagram,
  tiktok: publishTiktok,
  "twitter-x": publishX,
};

/**
 * Publica em UM provedor social conectado para a empresa.
 * Lança AppError (422 configuração/entrada, 502 provedor, 404 não conectado).
 */
export async function publishSocialPost(
  companyId: string,
  providerId: string,
  input: SocialPublishInput,
): Promise<SocialPublishResult> {
  if (!SOCIAL_PUBLISH_PROVIDERS.includes(providerId as SocialPublishProviderId)) {
    throw unprocessable(
      `Provedor "${providerId}" não publica por aqui. Suportados: ${SOCIAL_PUBLISH_PROVIDERS.join(", ")}.`,
    );
  }
  const provider = providerId as SocialPublishProviderId;
  const text = input.text?.trim() ?? "";
  if (!text) throw unprocessable("Informe o texto da publicação.");
  const senders = await resolveSenders(companyId);
  const sender: ResolvedSender | undefined = senders.find((s) => s.providerId === provider);
  if (!sender) {
    throw new AppError(
      404,
      "not_connected",
      `Nenhuma integração de publicação conectada para "${provider}" nesta empresa. Conecte-a em /integrations.`,
    );
  }
  try {
    return await PUBLISHERS[provider](sender.config, { ...input, text });
  } catch (err) {
    if (err instanceof AppError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(502, "provider_error", `Falha de rede ao publicar em ${provider}: ${message.slice(0, 300)}`);
  }
}
