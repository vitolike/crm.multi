import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections, type ChatChannel } from "@/db/schema";
import { sendCampaignMessage } from "@/lib/campaign-providers";
import { decryptSecret } from "@/lib/integrations/crypto";
import { resolveSenders } from "@/lib/integrations/connections";
import type { ChannelSendOutcome, NormalizedInbound, OutboundMessage } from "./types";

type Rec = Record<string, unknown>;

function asRec(v: unknown): Rec {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {};
}
function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asStr(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

export function isWithin24h(lastInteractionAt: Date | string | null | undefined, now = new Date()): boolean {
  if (!lastInteractionAt) return false;
  const t = typeof lastInteractionAt === "string" ? new Date(lastInteractionAt) : lastInteractionAt;
  return now.getTime() - t.getTime() <= 24 * 3600_000;
}

export async function getChannelConnection(companyId: string, channel: ChatChannel) {
  const [row] = await db
    .select()
    .from(chatChannelConnections)
    .where(and(eq(chatChannelConnections.companyId, companyId), eq(chatChannelConnections.channel, channel)))
    .limit(1);
  return row ?? null;
}

function decryptedToken(stored: string | null | undefined): string {
  if (!stored) return "";
  try {
    return decryptSecret(stored);
  } catch {
    return stored;
  }
}

function metaToken(conn: { accessToken?: string | null } | null, channel: ChatChannel): string {
  return (
    decryptedToken(conn?.accessToken) ||
    process.env.META_PAGE_ACCESS_TOKEN?.trim() ||
    (channel === "instagram"
      ? process.env.INSTAGRAM_ACCESS_TOKEN?.trim() || process.env.META_IG_ACCESS_TOKEN?.trim() || ""
      : process.env.MESSENGER_PAGE_ACCESS_TOKEN?.trim() || "")
  );
}

function flattenForText(msg: OutboundMessage): string {
  let text = msg.text;
  const labels: string[] = [];
  if (msg.buttons?.length) labels.push(...msg.buttons.map((b) => b.label));
  if (msg.quick_replies?.length) labels.push(...msg.quick_replies);
  if (labels.length) text = `${text}\n\n${labels.join(" | ")}`;
  return text;
}

async function postJson(url: string, payload: unknown, headers: Record<string, string>): Promise<{ ok: boolean; status: number; json: Rec | null; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text().catch(() => "");
  let json: Rec | null = null;
  try {
    json = asRec(JSON.parse(text));
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function sendViaMeta(
  companyId: string,
  channel: "instagram" | "messenger",
  recipientId: string,
  msg: OutboundMessage,
  opts: { lastInteractionAt?: Date | string | null; messageTag?: string },
): Promise<ChannelSendOutcome> {
  const tag = msg.message_tag || opts.messageTag;
  const within = isWithin24h(opts.lastInteractionAt ?? null);
  if (!within && !tag) {
    return { ok: false, outsideWindow: true, provider: `meta:${channel}`, providerMessageId: null, error: "Fora da janela de 24h (Meta): use uma Message Tag aprovada." };
  }
  const conn = await getChannelConnection(companyId, channel).catch(() => null);
  const token = metaToken(conn, channel);
  if (!token) {
    return { ok: true, simulated: true, provider: `simulado:${channel}`, providerMessageId: null, error: null };
  }
  const message: Rec = msg.buttons?.length
    ? {
        attachment: {
          type: "template",
          payload: {
            template_type: "button",
            text: msg.text.slice(0, 640),
            buttons: msg.buttons.slice(0, 3).map((b) =>
              b.url
                ? { type: "web_url", url: b.url, title: b.label.slice(0, 20) }
                : { type: "postback", title: b.label.slice(0, 20), payload: (b.postback || b.label).slice(0, 1000) },
            ),
          },
        },
      }
    : { text: msg.text };
  const body: Rec = {
    recipient: { id: recipientId },
    messaging_type: tag ? "MESSAGE_TAG" : "RESPONSE",
    ...(tag ? { tag } : {}),
    message,
  };
  try {
    const res = await postJson("https://graph.facebook.com/v20.0/me/messages", body, {
      Authorization: `Bearer ${token}`,
    });
    if (!res.ok) {
      return { ok: false, provider: `meta:${channel}`, providerMessageId: null, error: `HTTP ${res.status} ${res.text.slice(0, 300)}` };
    }
    const mid = typeof res.json?.message_id === "string" ? res.json.message_id : null;
    return { ok: true, provider: `meta:${channel}`, providerMessageId: mid, error: null };
  } catch (err) {
    return { ok: false, provider: `meta:${channel}`, providerMessageId: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Envia uma mensagem de saída por um canal (com fallback simulado sem credenciais). */
export async function sendOutgoing(
  companyId: string,
  channel: ChatChannel,
  recipientId: string,
  msg: OutboundMessage,
  opts: { lastInteractionAt?: Date | string | null; messageTag?: string; phone?: string | null } = {},
): Promise<ChannelSendOutcome> {
  if (channel === "web") {
    return { ok: true, simulated: true, provider: "web", providerMessageId: null, error: null };
  }
  if (channel === "tiktok") {
    return { ok: true, simulated: true, provider: "simulado:tiktok", providerMessageId: null, error: null };
  }
  if (channel === "instagram" || channel === "messenger") {
    return sendViaMeta(companyId, channel, recipientId, msg, opts);
  }
  if (channel === "whatsapp") {
    const within = isWithin24h(opts.lastInteractionAt ?? null);
    if (!within && !opts.lastInteractionAt) {
      // Sem histórico: primeira conversa — envio permitido (sessão aberta).
    } else if (!within) {
      return { ok: false, outsideWindow: true, provider: "whatsapp", providerMessageId: null, error: "Fora da janela de 24h do WhatsApp: use um template aprovado." };
    }
    const recipient = opts.phone || recipientId;
    const senders = await resolveSenders(companyId).catch(() => []);
    const sender = senders.find((s) => s.channel === "whatsapp") ?? null;
    const res = await sendCampaignMessage({ channel: "whatsapp", recipient, body: flattenForText(msg) }, sender);
    return { ok: res.ok, simulated: res.simulated, provider: res.provider, providerMessageId: res.providerMessageId, error: res.error };
  }
  if (channel === "telegram") {
    const senders = await resolveSenders(companyId).catch(() => []);
    const sender = senders.find((s) => s.channel === "telegram") ?? null;
    const res = await sendCampaignMessage({ channel: "telegram", recipient: recipientId, body: flattenForText(msg) }, sender);
    return { ok: res.ok, simulated: res.simulated, provider: res.provider, providerMessageId: res.providerMessageId, error: res.error };
  }
  return { ok: true, simulated: true, provider: `simulado:${channel}`, providerMessageId: null, error: null };
}

/* ------------------------------------------------------------------ */
/* Verificação de assinaturas / challenge                              */
/* ------------------------------------------------------------------ */

export function verifyMetaChallenge(query: URLSearchParams, verifyToken: string): string | null {
  const mode = query.get("hub.mode");
  const token = query.get("hub.verify_token");
  const challenge = query.get("hub.challenge");
  if (mode === "subscribe" && token && verifyToken && token === verifyToken && challenge) return challenge;
  return null;
}

export function verifyWhatsappSignature(rawBody: string, signatureHeader: string | null, appSecret: string | undefined): boolean {
  if (!appSecret) return true; // sem segredo configurado, aceita (dev)
  const expected = "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const provided = signatureHeader ?? "";
  try {
    return provided.length === expected.length && timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function verifyTelegramSecret(header: string | null, secret: string | undefined): boolean {
  if (!secret) return true;
  return (header ?? "") === secret;
}

/* ------------------------------------------------------------------ */
/* Normalização de webhooks                                            */
/* ------------------------------------------------------------------ */

export function normalizeMeta(payload: unknown, channel: "instagram" | "messenger"): NormalizedInbound[] {
  const out: NormalizedInbound[] = [];
  const root = asRec(payload);
  for (const entry of asArr(root.entry)) {
    const e = asRec(entry);
    // messaging[] (Messenger / IG novo)
    for (const item of asArr(e.messaging)) {
      const m = asRec(item);
      const senderId = asStr(asRec(m.sender).id);
      if (!senderId) continue;
      const text = asStr(asRec(m.message).text);
      const postback = asStr(asRec(m.postback).payload) || asStr(asRec(m.message).quick_reply && asRec(asRec(m.message).quick_reply).payload);
      const attachments = asArr(asRec(m.message).attachments);
      const isStoryReply = attachments.some((a) => asStr(asRec(a).type) === "story_reply");
      out.push({
        channel,
        channelUserId: senderId,
        eventType: postback ? "postback" : isStoryReply ? "story_reply" : "message",
        text,
        postback,
        externalMessageId: asStr(asRec(m.message).mid),
        raw: item,
      });
    }
    // changes[] (comentários / IG antigo)
    for (const change of asArr(e.changes)) {
      const c = asRec(change);
      const value = asRec(c.value);
      const field = asStr(c.field);
      const senderId = asStr(asRec(value.sender).id) || asStr(asRec(value.from).id);
      if (!senderId) continue;
      const commentText = asStr(value.text);
      const msgText = asStr(asRec(value.message).text);
      const isComment = field === "comments" || !!commentText;
      out.push({
        channel,
        channelUserId: senderId,
        eventType: isComment ? "comment" : "message",
        text: commentText ?? msgText,
        senderName: asStr(asRec(value.from).username) || asStr(asRec(value.sender).username),
        raw: change,
      });
    }
  }
  return out;
}

export function normalizeWhatsApp(payload: unknown): NormalizedInbound[] {
  const out: NormalizedInbound[] = [];
  const root = asRec(payload);
  for (const entry of asArr(root.entry)) {
    for (const change of asArr(asRec(entry).changes)) {
      const value = asRec(asRec(change).value);
      const contacts = asArr(value.contacts);
      const nameByWaId = new Map<string, string>();
      for (const c of contacts) {
        const rec = asRec(c);
        const waId = asStr(rec.wa_id);
        const nm = asStr(asRec(rec.profile).name);
        if (waId && nm) nameByWaId.set(waId, nm);
      }
      for (const msgRaw of asArr(value.messages)) {
        const msg = asRec(msgRaw);
        const from = asStr(msg.from);
        if (!from) continue;
        const text = asStr(asRec(msg.text).body) || asStr(asRec(msg.button).text) || asStr(asRec(msg.interactive).body_text);
        const buttonReply = asStr(asRec(msg.button_reply).id) || asStr(asRec(msg.list_reply).id);
        out.push({
          channel: "whatsapp",
          channelUserId: from,
          senderName: nameByWaId.get(from),
          eventType: buttonReply ? "postback" : "message",
          text,
          postback: buttonReply,
          externalMessageId: asStr(msg.id),
          raw: msgRaw,
        });
      }
    }
  }
  return out;
}

export function normalizeTelegram(update: unknown): NormalizedInbound[] {
  const u = asRec(update);
  const out: NormalizedInbound[] = [];
  const message = asRec(u.message);
  if (message.from) {
    const from = asRec(message.from);
    const id = from.id;
    if (id !== undefined) {
      out.push({
        channel: "telegram",
        channelUserId: String(id),
        senderName: [asStr(from.first_name), asStr(from.last_name)].filter(Boolean).join(" ") || undefined,
        eventType: "message",
        text: asStr(message.text),
        externalMessageId: message.message_id !== undefined ? String(message.message_id) : undefined,
        language: asStr(from.language_code),
        raw: update,
      });
      return out;
    }
  }
  const cb = asRec(u.callback_query);
  if (cb.from) {
    const from = asRec(cb.from);
    if (from.id !== undefined) {
      out.push({
        channel: "telegram",
        channelUserId: String(from.id),
        eventType: "postback",
        postback: asStr(cb.data),
        text: asStr(cb.data),
        raw: update,
      });
    }
  }
  return out;
}

export function normalizeTikTok(payload: unknown): NormalizedInbound[] {
  const p = asRec(payload);
  const userId = asStr(p.open_id) || asStr(p.user_id) || asStr(p.from_user_id) || asStr(asRec(p.sender).id);
  if (!userId) return [];
  const text = asStr(p.text) || asStr(p.message) || asStr(p.content) || asStr(p.comment_text) || asStr(asRec(p.comment).text);
  const ev = (asStr(p.event) || asStr(p.type) || "").toLowerCase();
  return [
    {
      channel: "tiktok",
      channelUserId: userId,
      senderName: asStr(p.nickname) || asStr(p.user_name) || asStr(p.sender_name),
      eventType: ev.includes("comment") ? "comment" : "message",
      text,
      externalMessageId: asStr(p.message_id) || asStr(p.id),
      raw: payload,
    },
  ];
}
