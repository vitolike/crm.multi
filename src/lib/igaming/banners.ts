/**
 * Banners dinâmicos (spec 2.5 — módulos plugáveis do ecossistema).
 *
 * Servidos por jogador conforme: slot de exibição, segmento (avaliação na
 * hora via segmentContainsPlayer), janela de veiculação (starts_at/ends_at)
 * e prioridade. Banners sem segmento valem para todos os jogadores.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igBanners, type IgBannerRow } from "@/db/schema";
import { notFound, unprocessable } from "@/lib/errors";
import { segmentContainsPlayer } from "./engagement";

export interface BannerLike {
  isActive: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  priority: number;
  createdAt: Date;
}

/** Puro: ativos + dentro da janela, ordenados por prioridade e criação. */
export function selectBanners<T extends BannerLike>(rows: T[], now = new Date()): T[] {
  return rows
    .filter((b) => b.isActive
      && (!b.startsAt || b.startsAt <= now)
      && (!b.endsAt || b.endsAt >= now))
    .sort((a, b) => b.priority - a.priority || b.createdAt.getTime() - a.createdAt.getTime());
}

export function bannerToApi(b: IgBannerRow) {
  return {
    id: b.id, company_id: b.companyId, name: b.name, slot: b.slot,
    segment_id: b.segmentId, title: b.title, subtitle: b.subtitle,
    image_url: b.imageUrl, link_url: b.linkUrl, background_color: b.backgroundColor,
    priority: b.priority, starts_at: b.startsAt, ends_at: b.endsAt,
    is_active: b.isActive, created_at: b.createdAt, updated_at: b.updatedAt,
  };
}

/** Banners ativos de um slot para um jogador (segmento + janela + prioridade). */
export async function listBannersForPlayer(
  companyId: string, playerId: string, slot = "home", limit = 20,
): Promise<ReturnType<typeof bannerToApi>[]> {
  const rows = await db.select().from(igBanners)
    .where(and(eq(igBanners.companyId, companyId), eq(igBanners.slot, slot)));
  const out: ReturnType<typeof bannerToApi>[] = [];
  for (const b of selectBanners(rows)) {
    if (b.segmentId && !(await segmentContainsPlayer(companyId, b.segmentId, playerId))) continue;
    out.push(bannerToApi(b));
    if (out.length >= limit) break;
  }
  return out;
}

export async function listBanners(
  companyId: string, opts: { slot?: string; active?: boolean } = {},
): Promise<IgBannerRow[]> {
  const conds = [eq(igBanners.companyId, companyId)];
  if (opts.slot) conds.push(eq(igBanners.slot, opts.slot));
  if (opts.active !== undefined) conds.push(eq(igBanners.isActive, opts.active));
  return db.select().from(igBanners)
    .where(and(...conds))
    .orderBy(desc(igBanners.priority), desc(igBanners.createdAt))
    .limit(200);
}

export interface BannerInput {
  /** obrigatório na criação; opcional no PATCH (mantém o atual) */
  name?: string;
  slot?: string;
  segment_id?: string | null;
  title?: string;
  subtitle?: string;
  image_url?: string;
  link_url?: string;
  background_color?: string;
  priority?: number;
  starts_at?: string | null;
  ends_at?: string | null;
  is_active?: boolean;
}

function parseWindow(startsAt?: string | null, endsAt?: string | null): { startsAt: Date | null; endsAt: Date | null } {
  const to = (v?: string | null) => {
    if (v == null || v === "") return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw unprocessable("starts_at/ends_at inválidos (ISO).");
    return d;
  };
  return { startsAt: to(startsAt), endsAt: to(endsAt) };
}

export async function createBanner(companyId: string, actor: string, input: BannerInput): Promise<IgBannerRow> {
  const name = String(input.name ?? "").trim();
  if (name.length < 2 || name.length > 120) throw unprocessable("name deve ter entre 2 e 120 caracteres.");
  const { startsAt, endsAt } = parseWindow(input.starts_at, input.ends_at);
  if (startsAt && endsAt && endsAt <= startsAt) throw unprocessable("ends_at deve ser posterior a starts_at.");
  const [row] = await db.insert(igBanners).values({
    companyId,
    name,
    slot: String(input.slot ?? "home").slice(0, 40),
    segmentId: input.segment_id ?? null,
    title: String(input.title ?? "").slice(0, 200),
    subtitle: String(input.subtitle ?? "").slice(0, 300),
    imageUrl: String(input.image_url ?? "").slice(0, 500),
    linkUrl: String(input.link_url ?? "").slice(0, 500),
    backgroundColor: String(input.background_color ?? "").slice(0, 20),
    priority: Number.isFinite(Number(input.priority)) ? Math.trunc(Number(input.priority)) : 0,
    startsAt,
    endsAt,
    isActive: input.is_active ?? true,
    createdBy: actor,
  }).returning();
  return row;
}

export async function getBanner(companyId: string, id: string): Promise<IgBannerRow> {
  const [row] = await db.select().from(igBanners)
    .where(and(eq(igBanners.id, id), eq(igBanners.companyId, companyId))).limit(1);
  if (!row) throw notFound("Banner");
  return row;
}

export async function updateBanner(companyId: string, id: string, patch: BannerInput): Promise<IgBannerRow> {
  const current = await getBanner(companyId, id);
  const name = patch.name != null ? String(patch.name).trim() : current.name;
  if (name.length < 2 || name.length > 120) throw unprocessable("name deve ter entre 2 e 120 caracteres.");
  const { startsAt, endsAt } = parseWindow(
    patch.starts_at !== undefined ? patch.starts_at : current.startsAt?.toISOString() ?? null,
    patch.ends_at !== undefined ? patch.ends_at : current.endsAt?.toISOString() ?? null,
  );
  if (startsAt && endsAt && endsAt <= startsAt) throw unprocessable("ends_at deve ser posterior a starts_at.");
  const [row] = await db.update(igBanners).set({
    name,
    slot: patch.slot != null ? String(patch.slot).slice(0, 40) : current.slot,
    segmentId: patch.segment_id !== undefined ? patch.segment_id : current.segmentId,
    title: patch.title != null ? String(patch.title).slice(0, 200) : current.title,
    subtitle: patch.subtitle != null ? String(patch.subtitle).slice(0, 300) : current.subtitle,
    imageUrl: patch.image_url != null ? String(patch.image_url).slice(0, 500) : current.imageUrl,
    linkUrl: patch.link_url != null ? String(patch.link_url).slice(0, 500) : current.linkUrl,
    backgroundColor: patch.background_color != null ? String(patch.background_color).slice(0, 20) : current.backgroundColor,
    priority: patch.priority != null ? Math.trunc(Number(patch.priority)) : current.priority,
    startsAt,
    endsAt,
    isActive: patch.is_active ?? current.isActive,
    updatedAt: new Date(),
  }).where(eq(igBanners.id, id)).returning();
  return row;
}

export async function deleteBanner(companyId: string, id: string): Promise<void> {
  await getBanner(companyId, id);
  await db.delete(igBanners).where(and(eq(igBanners.id, id), eq(igBanners.companyId, companyId)));
}