/**
 * Short links rastreáveis para SMS (spec 2.4.2).
 *
 * Cada URL http(s) do corpo do SMS é substituída por uma URL curta
 * `/api/v1/s/<code>`; a rota pública conta o clique (ig_short_links.clicks),
 * registra a interação CLICKED da mensagem e redireciona (302) para o
 * destino original. Sem base pública configurada (SHORT_LINK_BASE_URL/APP_URL),
 * o corpo é enviado sem encurtamento (fallback seguro).
 */
import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { igShortLinks } from "@/db/schema";

/** Alfabeto sem caracteres ambíguos (0/O, 1/l/I). */
const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
const CODE_LENGTH = 8;

export function makeShortCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/** Base pública dos links curtos; "" desliga o encurtamento. */
export function shortLinkBase(): string {
  return (process.env.SHORT_LINK_BASE_URL || process.env.APP_URL || "").replace(/\/+$/, "");
}

export function buildShortUrl(base: string, code: string): string {
  return `${base.replace(/\/+$/, "")}/api/v1/s/${code}`;
}

/** URLs http(s) do corpo (regex simples, suficiente p/ SMS). */
const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

export interface SmsShortenResult {
  body: string;
  links: number;
}

/**
 * Substitui as URLs do corpo por links curtos rastreáveis, persistindo uma
 * linha por link. `createLink` é injetável nos testes (parte pura aqui é a
 * substituição em si).
 */
export async function shortenSmsUrls(
  companyId: string,
  messageId: string,
  playerId: string,
  body: string,
): Promise<SmsShortenResult> {
  const base = shortLinkBase();
  if (!base || !body) return { body, links: 0 };
  const urls = body.match(URL_RE);
  if (!urls?.length) return { body, links: 0 };
  let out = body;
  let links = 0;
  for (const url of urls) {
    const code = makeShortCode();
    await db.insert(igShortLinks).values({
      companyId, messageId, playerId, shortCode: code, targetUrl: url,
    });
    out = out.replace(url, buildShortUrl(base, code));
    links++;
  }
  return { body: out, links };
}

/** Registro de clique da rota pública: conta + devolve o destino válido. */
export async function consumeShortLink(code: string): Promise<{
  targetUrl: string; messageId: string; playerId: string; companyId: string;
} | null> {
  const [row] = await db.select().from(igShortLinks)
    .where(eq(igShortLinks.shortCode, code)).limit(1);
  if (!row) return null;
  await db.update(igShortLinks)
    .set({ clicks: sql`${igShortLinks.clicks} + 1` })
    .where(and(eq(igShortLinks.id, row.id), eq(igShortLinks.companyId, row.companyId)));
  let target: URL;
  try { target = new URL(row.targetUrl); } catch { return null; }
  if (!["http:", "https:"].includes(target.protocol)) return null;
  return {
    targetUrl: target.toString(), messageId: row.messageId,
    playerId: row.playerId, companyId: row.companyId,
  };
}