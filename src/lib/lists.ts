/**
 * Módulo Listas — ranking de leads por movimentação (depósitos, jogadas,
 * valores, última atividade).
 *
 * Fonte dos dados: campos importados em leads.metadata (mov_*), presentes em
 * ~207k leads da base atual:
 *   mov_qtd_depositos, mov_qtd_jogadas, mov_total_deposito_brl,
 *   mov_total_apostado_brl, mov_primeiro/ultimo_deposito_em,
 *   mov_primeira/ultima_jogada_em, mov_classificacao, mov_fonte.
 *
 * Os membros são calculados NA HORA (SQL top-N sobre a tabela de leads — a
 * base é grande e um snapshot ficaria defasado). lead_lists guarda apenas as
 * DEFINIÇÕES das listas salvas (métrica + janela + filtros). Runbook de
 * índices de expressão para acelerar o top-N: migration 0018.
 *
 * Métricas de total são acumulado vitalício do snapshot importado; a janela
 * (dias) se aplica apenas às métricas de recência (ultima_jogada /
 * ultimo_deposito). O score_geral combina as quatro dimensões em escala
 * logarítmica (mesma fórmula de computeActivityScore abaixo).
 */

import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { leadLists, leads, type LeadListRow } from "@/db/schema";
import { conflict, notFound, unprocessable } from "@/lib/errors";

/* ------------------------------------------------------------- catálogo */

export interface ListMetricDef {
  key: string;
  label: string;
  /** "numeric" | "brl" | "datetime" | "score" — formatação no cliente. */
  unit: "numeric" | "brl" | "datetime" | "score";
  /** Métricas de recência aceitam janela (dias); as demais são lifetime. */
  recency: boolean;
  description: string;
}

export const LIST_METRICS: Record<string, ListMetricDef> = {
  score_geral: {
    key: "score_geral",
    label: "Movimentação geral (score)",
    unit: "score",
    recency: false,
    description:
      "Score composto: depósitos (×2) + jogadas + total depositado (×2) + total apostado, " +
      "em escala logarítmica — pondera volume e valor sem esmagar caudas longas.",
  },
  depositos_qtd: {
    key: "depositos_qtd",
    label: "Quantidade de depósitos",
    unit: "numeric",
    recency: false,
    description: "mov_qtd_depositos — número de depósitos (acumulado vitalício).",
  },
  depositos_total_brl: {
    key: "depositos_total_brl",
    label: "Total depositado (R$)",
    unit: "brl",
    recency: false,
    description: "mov_total_deposito_brl — soma depositada em R$ (acumulado vitalício).",
  },
  jogadas_qtd: {
    key: "jogadas_qtd",
    label: "Quantidade de jogadas",
    unit: "numeric",
    recency: false,
    description: "mov_qtd_jogadas — número de jogadas/apostas (acumulado vitalício).",
  },
  apostado_total_brl: {
    key: "apostado_total_brl",
    label: "Total apostado (R$)",
    unit: "brl",
    recency: false,
    description: "mov_total_apostado_brl — soma apostada em R$ (acumulado vitalício).",
  },
  ultima_jogada: {
    key: "ultima_jogada",
    label: "Atividade recente (última jogada)",
    unit: "datetime",
    recency: true,
    description: "mov_ultima_jogada_em — quem jogou mais recentemente (janela em dias opcional).",
  },
  ultimo_deposito: {
    key: "ultimo_deposito",
    label: "Depósitos recentes (último depósito)",
    unit: "datetime",
    recency: true,
    description: "mov_ultimo_deposito_em — quem depositou mais recentemente (janela em dias opcional).",
  },
};

export type ListMetric = keyof typeof LIST_METRICS;

export function isListMetric(key: unknown): key is ListMetric {
  return typeof key === "string" && key in LIST_METRICS;
}

/** Expressão SQL por métrica (whitelist — nada do usuário entra no SQL). */
const METRIC_EXPR: Record<ListMetric, SQL> = {
  score_geral: sql`(
      ln(1 + coalesce((${leads.metadata}->>'mov_qtd_depositos')::numeric, 0)) * 2
    + ln(1 + coalesce((${leads.metadata}->>'mov_qtd_jogadas')::numeric, 0))
    + ln(1 + coalesce((${leads.metadata}->>'mov_total_deposito_brl')::numeric, 0) / 100) * 2
    + ln(1 + coalesce((${leads.metadata}->>'mov_total_apostado_brl')::numeric, 0) / 100)
  )`,
  depositos_qtd: sql`((${leads.metadata}->>'mov_qtd_depositos')::numeric)`,
  depositos_total_brl: sql`((${leads.metadata}->>'mov_total_deposito_brl')::numeric)`,
  jogadas_qtd: sql`((${leads.metadata}->>'mov_qtd_jogadas')::numeric)`,
  apostado_total_brl: sql`((${leads.metadata}->>'mov_total_apostado_brl')::numeric)`,
  ultima_jogada: sql`((${leads.metadata}->>'mov_ultima_jogada_em')::timestamptz)`,
  ultimo_deposito: sql`((${leads.metadata}->>'mov_ultimo_deposito_em')::timestamptz)`,
};

/**
 * Espelho puro da fórmula do score_geral (documentação + testes). O ranking
 * usa a expressão SQL acima; esta função existe para explicar o score e
 * para consumers que recalculam client-side.
 */
export function computeActivityScore(v: {
  depositos?: number; jogadas?: number; totalDepositadoBrl?: number; totalApostadoBrl?: number;
}): number {
  const pos = (n: number | undefined) => Math.max(0, Number(n ?? 0) || 0);
  const score =
    Math.log(1 + pos(v.depositos)) * 2 +
    Math.log(1 + pos(v.jogadas)) +
    Math.log(1 + pos(v.totalDepositadoBrl) / 100) * 2 +
    Math.log(1 + pos(v.totalApostadoBrl) / 100);
  return Math.round(score * 100) / 100;
}

/* ---------------------------------------------------------- parâmetros */

export interface TopActiveParams {
  metric: ListMetric;
  windowDays: number | null;
  nicheId: string | null;
  status: string | null;
  faixa: string | null;
  q: string | null;
  limit: number;
  offset: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Valida/normaliza params do top-active (puro — testável sem banco). */
export function parseTopActiveParams(raw: {
  metric?: unknown; window_days?: unknown; niche_id?: unknown; status?: unknown;
  faixa?: unknown; q?: unknown; limit?: unknown; offset?: unknown;
}): TopActiveParams {
  const metric = raw.metric == null || raw.metric === "" ? "score_geral" : raw.metric;
  if (!isListMetric(metric)) {
    throw unprocessable(`Métrica inválida: ${String(raw.metric)} (use: ${Object.keys(LIST_METRICS).join(", ")}).`);
  }
  const intOr = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };
  let windowDays = intOr(raw.window_days);
  if (windowDays != null && (windowDays < 1 || windowDays > 3650)) {
    throw unprocessable("window_days deve estar entre 1 e 3650.");
  }
  if (!LIST_METRICS[metric].recency) windowDays = null; // totais são lifetime
  const nicheId = raw.niche_id == null || raw.niche_id === "" ? null : String(raw.niche_id);
  if (nicheId && !UUID_RE.test(nicheId)) throw unprocessable("niche_id inválido (UUID esperado).");
  const limitRaw = intOr(raw.limit) ?? 50;
  const offsetRaw = intOr(raw.offset) ?? 0;
  return {
    metric,
    windowDays,
    nicheId,
    status: raw.status == null || raw.status === "" ? null : String(raw.status).slice(0, 60),
    faixa: raw.faixa == null || raw.faixa === "" ? null : String(raw.faixa).slice(0, 120),
    q: raw.q == null || raw.q === "" ? null : String(raw.q).trim().slice(0, 100),
    limit: Math.min(200, Math.max(1, limitRaw)),
    offset: Math.min(100000, Math.max(0, offsetRaw)),
  };
}

/* ------------------------------------------------------------- consulta */

export interface TopActiveRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: string;
  source: string;
  score: number;
  faixa: string | null;
  classificacao: string | null;
  qtd_depositos: number | null;
  qtd_jogadas: number | null;
  total_depositado_brl: number | null;
  total_apostado_brl: number | null;
  ultima_jogada_em: string | null;
  ultimo_deposito_em: string | null;
  metric_value: number | string | null;
}

const numOrNull = (v: string | null): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Top-N de leads por movimentação. Busca apenas leads que possuem dados de
 * movimento no metadata (qualquer chave mov_* principal). Ordenação:
 * métrica desc (nulls por último), desempate por criação mais recente.
 */
export async function topActiveLeads(
  companyId: string, p: TopActiveParams,
): Promise<{ rows: TopActiveRow[]; has_more: boolean; metric: ListMetric; window_days: number | null }> {
  const metricDef = LIST_METRICS[p.metric];
  const expr = METRIC_EXPR[p.metric];
  const conds = [
    eq(leads.companyId, companyId),
    sql`(jsonb_exists(${leads.metadata}, 'mov_qtd_depositos')
      or jsonb_exists(${leads.metadata}, 'mov_qtd_jogadas')
      or jsonb_exists(${leads.metadata}, 'mov_total_deposito_brl')
      or jsonb_exists(${leads.metadata}, 'mov_total_apostado_brl'))`,
  ];
  if (p.nicheId) conds.push(eq(leads.nicheId, p.nicheId));
  if (p.status) conds.push(eq(leads.status, p.status));
  if (p.faixa) conds.push(sql`(${leads.metadata}->>'faixa') = ${p.faixa}`);
  if (p.q) {
    const like = `%${p.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(sql`(${leads.name} ilike ${like} or ${leads.email} ilike ${like} or ${leads.phone} ilike ${like})`);
  }
  if (metricDef.recency && p.windowDays) {
    conds.push(sql`(${expr}) >= now() - make_interval(days => ${p.windowDays})`);
  }
  const rows = await db
    .select({
      id: leads.id,
      name: leads.name,
      email: leads.email,
      phone: leads.phone,
      status: leads.status,
      source: leads.source,
      score: leads.score,
      faixa: sql<string | null>`(${leads.metadata}->>'faixa')`,
      classificacao: sql<string | null>`(${leads.metadata}->>'mov_classificacao')`,
      qtdDepositos: sql<string | null>`(${leads.metadata}->>'mov_qtd_depositos')`,
      qtdJogadas: sql<string | null>`(${leads.metadata}->>'mov_qtd_jogadas')`,
      totalDepositadoBrl: sql<string | null>`(${leads.metadata}->>'mov_total_deposito_brl')`,
      totalApostadoBrl: sql<string | null>`(${leads.metadata}->>'mov_total_apostado_brl')`,
      ultimaJogadaEm: sql<string | null>`(${leads.metadata}->>'mov_ultima_jogada_em')`,
      ultimoDepositoEm: sql<string | null>`(${leads.metadata}->>'mov_ultimo_deposito_em')`,
      metricValue: expr,
    })
    .from(leads)
    .where(and(...conds))
    .orderBy(sql`(${expr}) desc nulls last`, desc(leads.createdAt))
    .limit(p.limit + 1)
    .offset(p.offset);
  const hasMore = rows.length > p.limit;
  const slice = rows.slice(0, p.limit);
  return {
    rows: slice.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      status: r.status,
      source: r.source,
      score: r.score,
      faixa: r.faixa,
      classificacao: r.classificacao,
      qtd_depositos: numOrNull(r.qtdDepositos),
      qtd_jogadas: numOrNull(r.qtdJogadas),
      total_depositado_brl: numOrNull(r.totalDepositadoBrl),
      total_apostado_brl: numOrNull(r.totalApostadoBrl),
      ultima_jogada_em: r.ultimaJogadaEm,
      ultimo_deposito_em: r.ultimoDepositoEm,
      // métricas datetime vêm do driver como Date/string (normaliza p/ ISO);
      // métricas numéricas vêm como string do Postgres (converte p/ number)
      metric_value: r.metricValue instanceof Date
        ? r.metricValue.toISOString()
        : metricDef.recency
          ? (r.metricValue == null ? null : String(r.metricValue))
          : (r.metricValue == null || r.metricValue === "" ? null : Number(r.metricValue)),
    })),
    has_more: hasMore,
    metric: p.metric,
    window_days: metricDef.recency ? p.windowDays : null,
  };
}

/* ------------------------------------------------------- listas salvas */

export interface SavedListInput {
  /** obrigatório na criação; opcional no PATCH (mantém o atual) */
  name?: string;
  description?: string;
  metric?: string;
  window_days?: number | null;
  filters?: Record<string, unknown>;
}

export function listToListApi(row: LeadListRow) {
  return {
    id: row.id,
    company_id: row.companyId,
    name: row.name,
    description: row.description,
    metric: row.metric,
    window_days: row.windowDays,
    filters: row.filters ?? {},
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

function assertListMetric(metric: unknown): asserts metric is ListMetric {
  if (!isListMetric(metric)) {
    throw unprocessable(`Métrica inválida: ${String(metric)} (use: ${Object.keys(LIST_METRICS).join(", ")}).`);
  }
}

function normalizeWindow(metric: ListMetric, windowDays: unknown): number | null {
  if (windowDays == null || windowDays === "") return null;
  const n = Number(windowDays);
  if (!Number.isFinite(n) || n < 1 || n > 3650) {
    throw unprocessable("window_days deve estar entre 1 e 3650.");
  }
  return LIST_METRICS[metric].recency ? Math.trunc(n) : null;
}

export async function listSavedLists(companyId: string): Promise<ReturnType<typeof listToListApi>[]> {
  const rows = await db.select().from(leadLists)
    .where(eq(leadLists.companyId, companyId))
    .orderBy(desc(leadLists.createdAt)).limit(200);
  return rows.map(listToListApi);
}

export async function createSavedList(
  companyId: string, actor: string, input: SavedListInput,
): Promise<LeadListRow> {
  const name = String(input.name ?? "").trim();
  if (name.length < 2 || name.length > 120) throw unprocessable("name deve ter entre 2 e 120 caracteres.");
  const metric = input.metric ?? "score_geral";
  assertListMetric(metric);
  const dup = await db.select({ id: leadLists.id }).from(leadLists)
    .where(and(eq(leadLists.companyId, companyId), sql`lower(${leadLists.name}) = lower(${name})`)).limit(1);
  if (dup.length) throw conflict(`Já existe uma lista chamada "${name}".`);
  const [row] = await db.insert(leadLists).values({
    companyId,
    name,
    description: String(input.description ?? "").slice(0, 500),
    metric,
    windowDays: normalizeWindow(metric, input.window_days),
    filters: (input.filters ?? {}) as Record<string, unknown>,
    createdBy: actor,
  }).returning();
  return row;
}

export async function getSavedList(companyId: string, id: string): Promise<LeadListRow> {
  const [row] = await db.select().from(leadLists)
    .where(and(eq(leadLists.id, id), eq(leadLists.companyId, companyId))).limit(1);
  if (!row) throw notFound("Lista");
  return row;
}

export async function updateSavedList(
  companyId: string, id: string, patch: SavedListInput,
): Promise<LeadListRow> {
  const current = await getSavedList(companyId, id);
  const metric = patch.metric ?? current.metric;
  assertListMetric(metric);
  const name = patch.name != null ? String(patch.name).trim() : current.name;
  if (name.length < 2 || name.length > 120) throw unprocessable("name deve ter entre 2 e 120 caracteres.");
  if (name !== current.name) {
    const dup = await db.select({ id: leadLists.id }).from(leadLists)
      .where(and(
        eq(leadLists.companyId, companyId), sql`lower(${leadLists.name}) = lower(${name})`,
        sql`${leadLists.id} <> ${id}`,
      )).limit(1);
    if (dup.length) throw conflict(`Já existe uma lista chamada "${name}".`);
  }
  const [row] = await db.update(leadLists).set({
    name,
    description: patch.description != null ? String(patch.description).slice(0, 500) : current.description,
    metric,
    windowDays: patch.window_days !== undefined ? normalizeWindow(metric, patch.window_days) : current.windowDays,
    filters: patch.filters != null ? (patch.filters as Record<string, unknown>) : current.filters,
    updatedAt: new Date(),
  }).where(eq(leadLists.id, id)).returning();
  return row;
}

export async function deleteSavedList(companyId: string, id: string): Promise<void> {
  await getSavedList(companyId, id);
  await db.delete(leadLists).where(and(eq(leadLists.id, id), eq(leadLists.companyId, companyId)));
}

/** Membros de uma lista salva (config exata da lista; limit opcional). */
export async function savedListMembers(
  companyId: string, id: string, opts: { limit?: number; q?: string | null } = {},
) {
  const list = await getSavedList(companyId, id);
  const filters = (list.filters ?? {}) as Record<string, unknown>;
  const p = parseTopActiveParams({
    metric: list.metric,
    window_days: list.windowDays,
    niche_id: filters.niche_id ?? null,
    status: filters.status ?? null,
    faixa: filters.faixa ?? null,
    q: opts.q ?? filters.q ?? null,
    limit: opts.limit ?? 50,
  });
  const result = await topActiveLeads(companyId, p);
  return { list: listToListApi(list), ...result };
}