/**
 * iGaming Engagement — lógica de domínio pura (sem DB/Next), testável.
 *
 * Adaptado da spec para o CRM Multi: tenant = companies.id, jogador =
 * ig_players (+ leads), event bus = event store Postgres (ig_events) com
 * despacho síncrono no ingest (sem Kafka: o `dispatch` retomável cobre
 * atrasos/expirações; o contrato externo é o mesmo — POST /igaming/events).
 * Nenhuma decisão usa `eval`: condições são árvores JSON validadas.
 */

export type Ctx = Record<string, unknown>;

export interface Condition {
  field: string;
  operator: string;
  value?: unknown;
}
export interface ConditionTree {
  op?: "AND" | "OR" | "NOT";
  conditions?: Array<Condition | ConditionTree>;
}

export const CONDITION_OPERATORS = [
  "==", "=", "!=", ">", "<", ">=", "<=",
  "in", "between", "contains", "matches_regex", "exists", "not_exists",
] as const;

export function resolvePath(ctx: Ctx, field: string): unknown {
  if (field in ctx) return ctx[field];
  let obj: unknown = ctx;
  for (const part of field.split(".")) {
    if (obj && typeof obj === "object" && part in (obj as Ctx)) obj = (obj as Ctx)[part];
    else return undefined;
  }
  return obj;
}

function cmp(actual: unknown, operator: string, value: unknown): boolean {
  switch (operator) {
    case "exists": return actual !== undefined && actual !== null;
    case "not_exists": return actual === undefined || actual === null;
    case "==": case "=": return actual === value;
    case "!=": return actual !== value;
    case ">": return actual != null && (actual as number) > (value as number);
    case "<": return actual != null && (actual as number) < (value as number);
    case ">=": return actual != null && (actual as number) >= (value as number);
    case "<=": return actual != null && (actual as number) <= (value as number);
    case "in": return Array.isArray(value) && value.includes(actual as never);
    case "between": {
      if (!Array.isArray(value) || value.length !== 2 || actual == null) return false;
      const n = Number(actual);
      return n >= Number(value[0]) && n <= Number(value[1]);
    }
    case "contains":
      if (typeof actual === "string" && typeof value === "string") return actual.includes(value);
      if (Array.isArray(actual)) return actual.includes(value as never);
      return false;
    case "matches_regex": {
      if (typeof actual !== "string" || typeof value !== "string") return false;
      try { return new RegExp(value).test(actual); } catch { return false; }
    }
    default: return false;
  }
}

/** Avalia árvore AND/OR/NOT (mesma semântica do SegmentDefinition da CX, +ops). */
export function evalConditionTree(tree: ConditionTree | null | undefined, ctx: Ctx): boolean {
  if (!tree?.conditions?.length) return true;
  const results = tree.conditions.map((c) => {
    if ("conditions" in c) return evalConditionTree(c as ConditionTree, ctx);
    const cond = c as Condition;
    return cmp(resolvePath(ctx, cond.field), cond.operator, cond.value);
  });
  const op = tree.op ?? "AND";
  if (op === "OR") return results.some(Boolean);
  if (op === "NOT") return !results.every(Boolean);
  return results.every(Boolean);
}

export function countConditions(tree: ConditionTree | null | undefined): number {
  if (!tree?.conditions) return 0;
  return tree.conditions.reduce(
    (acc, c) => acc + ("conditions" in c ? countConditions(c as ConditionTree) : 1), 0,
  );
}

export function validateConditionTree(
  tree: unknown, path = "conditions",
): asserts tree is ConditionTree {
  if (tree == null) return;
  if (typeof tree !== "object" || Array.isArray(tree)) throw new Error(`${path}: objeto esperado`);
  const t = tree as ConditionTree;
  if (t.op !== undefined && !["AND", "OR", "NOT"].includes(t.op)) {
    throw new Error(`${path}.op inválido: ${String(t.op)} (use AND|OR|NOT)`);
  }
  if (!Array.isArray(t.conditions)) throw new Error(`${path}.conditions deve ser um array`);
  if (t.conditions.length > 50) throw new Error(`${path}.conditions excede 50 itens`);
  t.conditions.forEach((c, i) => {
    const p = `${path}[${i}]`;
    if (typeof c !== "object" || c === null) throw new Error(`${p}: condição inválida`);
    if ("conditions" in c) { validateConditionTree(c, p); return; }
    const cond = c as Condition;
    if (!cond.field || typeof cond.field !== "string") throw new Error(`${p}.field obrigatório`);
    if (cond.field.split(".").some((seg) => seg.startsWith("_"))) {
      throw new Error(`${p}.field: campo privado não permitido`);
    }
    if (!(CONDITION_OPERATORS as readonly string[]).includes(cond.operator)) {
      throw new Error(`${p}.operator inválido: ${cond.operator}`);
    }
    if (cond.operator === "between" && (!Array.isArray(cond.value) || cond.value.length !== 2)) {
      throw new Error(`${p}.value: 'between' exige [min, max]`);
    }
    if (cond.operator === "matches_regex") {
      try { new RegExp(String(cond.value ?? "")); } catch { throw new Error(`${p}.value: regex inválida`); }
    }
  });
}

/* ------------------------------------------------------------ hash / RNG */
export function hashString(s: string): number {
  // FNV-1a 32-bit (determinístico entre processos — base de splits e rolls)
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Mulberry32 semeado por string — RNG auditável dos minijogos/jackpots. */
export function seededRng(seed: string): () => number {
  let a = hashString(seed) || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicRoll(key: string): number {
  return hashString(key) / 4294967296;
}

/** Variante A/B/holdout determinística por jogador+jornada (mesma em replay). */
export function deterministicVariant(
  playerKey: string, journeyKey: string, percentB = 50, holdoutPercent = 0,
): { variant: "A" | "B" | "holdout"; roll: number } {
  const roll = (hashString(`${journeyKey}:${playerKey}`) % 10000) / 100;
  if (roll < holdoutPercent) return { variant: "holdout", roll };
  const b = Math.min(100, Math.max(0, percentB));
  return { variant: roll < holdoutPercent + b ? "B" : "A", roll };
}

export function weightedPick<T>(items: T[], weightOf: (item: T) => number, roll: number): T | null {
  const total = items.reduce((acc, it) => acc + Math.max(0, weightOf(it)), 0);
  if (!items.length || total <= 0) return null;
  let cursor = Math.min(Math.max(roll, 0), 0.999999) * total;
  for (const it of items) {
    cursor -= Math.max(0, weightOf(it));
    if (cursor < 0) return it;
  }
  return items[items.length - 1];
}

/** Teste χ² de aderência dos prêmios aos pesos configurados (critério 2.4). */
export function chiSquare(observed: number[], weights: number[]): { chi2: number; df: number; expected: number[] } {
  const totalObs = observed.reduce((a, b) => a + b, 0);
  const totalW = weights.reduce((a, b) => a + b, 0);
  const expected = weights.map((w) => (totalW > 0 ? (totalObs * w) / totalW : 0));
  let chi2 = 0;
  observed.forEach((o, i) => {
    if (expected[i] > 0) chi2 += ((o - expected[i]) ** 2) / expected[i];
  });
  return { chi2: Math.round(chi2 * 1000) / 1000, df: Math.max(0, observed.length - 1), expected };
}

/* -------------------------------------------------------- períodos/janelas */
export function periodKey(kind: string, date: Date): string {
  switch (kind) {
    case "daily": return date.toISOString().slice(0, 10);
    case "weekly": {
      const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      const day = (d.getUTCDay() + 6) % 7; // seg = 0
      d.setUTCDate(d.getUTCDate() - day + 3); // quinta da semana ISO
      const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
      const fday = (firstThu.getUTCDay() + 6) % 7;
      firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
      const week = 1 + Math.round((d.getTime() - firstThu.getTime()) / (7 * 86400000));
      return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
    }
    case "seasonal": return `${date.getUTCFullYear()}-Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
    case "session": return "session";
    default: return "all"; // lifetime
  }
}

export function accumulatorMilestoneCrossed(prev: number, next: number, step: number): boolean {
  if (!(step > 0)) return false;
  return Math.floor(next / step) > Math.floor(prev / step);
}

/* ------------------------------------------------------------------ níveis */
export interface IgLevelLike { level: number; xpRequired: number }
export function levelForXp(xp: number, levels: IgLevelLike[]): IgLevelLike | null {
  if (!levels.length) return null;
  const sorted = [...levels].sort((a, b) => a.xpRequired - b.xpRequired);
  let current = sorted[0];
  for (const l of sorted) if (xp >= l.xpRequired) current = l;
  return current;
}

export function defaultXpForEvent(type: string, payload: Ctx): number {
  if (typeof payload.xp === "number") return payload.xp;
  const amount = Number(payload.amount ?? payload.stake ?? 0) || 0;
  if (type === "bet.placed" || type === "bet.settled") return Math.floor(amount / 10);
  if (type === "deposit.completed") return 10;
  if (type === "mission.completed") return 5;
  if (type === "session.started") return 1;
  return 0;
}

/* ------------------------------------------------------------------- bônus */
export function gameContribution(gameId: string | undefined, contributions: Ctx | undefined): number {
  const map = (contributions ?? {}) as Record<string, unknown>;
  const v = gameId && gameId in map ? map[gameId] : map.default;
  const n = Number(v ?? 1);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1) : 1;
}

export function wageringProgress(amount: number, gameId: string | undefined, contributions: Ctx | undefined): number {
  return amount * gameContribution(gameId, contributions);
}

export function bonusAmountForDeposit(config: Ctx, depositAmount: number): number {
  const percent = Number(config.percent ?? 0);
  const cap = config.cap != null ? Number(config.cap) : Infinity;
  if (percent > 0) return Math.round(Math.min((depositAmount * percent) / 100, cap) * 100) / 100;
  return Number(config.fixed_amount ?? 0);
}

/** Personalização: escala o teto da campanha por LTV/churn (Módulo 3 + 5). */
export function dynamicBonusAmount(
  base: number, opts: { cap?: number; ltv?: number | null; churnRisk?: number | null; deposits30d?: number },
): number {
  const cap = opts.cap != null ? Number(opts.cap) : Infinity;
  let factor = 1;
  if (opts.churnRisk != null && opts.churnRisk >= 0.7) factor += 0.5; // retenção
  else if (opts.churnRisk != null && opts.churnRisk >= 0.4) factor += 0.2;
  if ((opts.ltv ?? 0) >= 1000) factor += 0.3;
  if ((opts.deposits30d ?? 0) === 0) factor *= 0.8; // sem atividade recente: conservador
  return Math.round(Math.min(base * factor, cap) * 100) / 100;
}

/* ---------------------------------------------------------------- templates */
export function renderTemplate(body: string, vars: Ctx): string {
  return (body || "").replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, key: string) => {
    const v = resolvePath(vars, key);
    return v == null ? "" : String(v);
  });
}

/* ----------------------------------------------------------- quiet hours */
export function inQuietHours(hour: number, start = 22, end = 8): boolean {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

export function hourInTimezone(date: Date, timezone: string): { hour: number; minute: number; weekday: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const wd: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { hour: Number(get("hour")) % 24, minute: Number(get("minute")), weekday: wd[get("weekday")] ?? date.getDay() };
  } catch {
    return { hour: date.getHours(), minute: date.getMinutes(), weekday: date.getDay() };
  }
}

/**
 * Atraso de nó `delay`: fixo (seconds/hours) ou até horário/dia (no fuso do
 * jogador). Retorna a data de retomada; `next_session` retorna null
 * (o runner estaciona a run até um `session.started`).
 */
export function computeDelayUntil(
  config: Ctx, now: Date, timezone = "UTC",
): { resumeAt: Date | null; waitForNextSession: boolean } {
  if (config.next_session === true || config.until === "next_session") {
    return { resumeAt: null, waitForNextSession: true };
  }
  const fixedMs = (Number(config.seconds ?? 0) || 0) * 1000 + (Number(config.hours ?? 0) || 0) * 3600000
    + (Number(config.minutes ?? 0) || 0) * 60000;
  if (fixedMs > 0) return { resumeAt: new Date(now.getTime() + fixedMs), waitForNextSession: false };
  const parts = hourInTimezone(now, timezone);
  const nowMinutes = parts.hour * 60 + parts.minute;
  let targetMinutes = nowMinutes;
  if (typeof config.until_time === "string" && /^\d{1,2}:\d{2}$/.test(config.until_time)) {
    const [h, m] = config.until_time.split(":").map(Number);
    targetMinutes = h * 60 + m;
  }
  let days = 0;
  if (typeof config.weekday === "number") {
    days = (config.weekday - parts.weekday + 7) % 7;
  }
  let deltaMin = days * 1440 + (targetMinutes - nowMinutes);
  if (deltaMin <= 0) deltaMin += days === 0 ? 1440 : 0;
  if (deltaMin < 0) deltaMin = 0;
  return { resumeAt: new Date(now.getTime() + deltaMin * 60000), waitForNextSession: false };
}

/* ------------------------------------------------------------------- PII */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  return `${user.slice(0, 1)}***@${domain}`;
}
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  return digits.length > 4 ? `***${digits.slice(-4)}` : "***";
}

/* -------------------------------------------------------------- torneios */
export function tournamentCandidate(metric: string, payload: Ctx): { value: number; mode: "max" | "sum" } | null {
  const amount = Number(payload.amount ?? payload.stake ?? 0) || 0;
  switch (metric) {
    case "max_bet": return { value: amount, mode: "max" };
    case "max_multiplier": return { value: Number(payload.multiplier ?? 0) || 0, mode: "max" };
    case "rounds": return { value: 1, mode: "sum" };
    case "points": return { value: Number(payload.points ?? amount) || 0, mode: "sum" };
    default: return null;
  }
}

/* ==================================================================== IA (M5)
 * Modelos de referência determinísticos e explicáveis. Os pesos vivem em
 * domain.ts (versionados junto do código / ig_ai_models.params no banco) e
 * toda predição guarda features + contribuições — nunca decide no escuro.
 */
export interface PlayerFeatures {
  days_since_last_bet: number;
  days_since_last_deposit: number;
  days_since_last_session: number;
  bets_7d: number;
  bets_30d: number;
  deposits_30d: number;
  deposit_sum_30d: number;
  ggr_30d: number;
  sessions_7d: number;
  tenure_days: number;
  avg_bet_amount: number;
  std_bet_amount: number;
  last_bet_amount: number;
  bets_last_hour: number;
  bet_count_total: number;
  deposit_count_total: number;
}

export interface Explanation { feature: string; value: number; contribution: number }
const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function churnModel(f: PlayerFeatures): { score: number; explanations: Explanation[] } {
  const terms: Array<[string, number, number]> = [
    ["days_since_last_bet", f.days_since_last_bet, 0.09],
    ["days_since_last_deposit", f.days_since_last_deposit, 0.02],
    ["days_since_last_session", f.days_since_last_session, 0.04],
    ["bets_7d", f.bets_7d, -0.06],
    ["bets_30d", f.bets_30d, -0.015],
    ["sessions_7d", f.sessions_7d, -0.12],
    ["deposits_30d", f.deposits_30d, -0.08],
  ];
  const trend = f.bets_30d > 0 ? (f.bets_7d * 7) / Math.max(f.bets_30d, 1) : 0;
  const trendPenalty = trend < 0.5 && f.bets_30d >= 8 ? 0.6 : 0; // ritmo 7d << ritmo 30d
  const z0 = -2.4;
  const z = z0 + terms.reduce((a, [, v, w]) => a + v * w, 0) + trendPenalty;
  const score = 1 / (1 + Math.exp(-z));
  const explanations = terms
    .map(([feature, value, w]) => ({ feature, value: round4(value), contribution: round4(value * w) }))
    .concat(trendPenalty ? [{ feature: "pace_trend_7d_vs_30d", value: round4(trend), contribution: trendPenalty }] : [])
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  return { score: round4(Math.min(0.99, Math.max(0.01, score))), explanations };
}

export function ltvModel(f: PlayerFeatures, churnRisk: number): { score: number; explanations: Explanation[] } {
  const monthlyNet = Math.max(f.ggr_30d, 0);
  const remainingMonths = Math.min(24, Math.max(0.5, 12 * (1 - churnRisk)));
  const score = Math.round(monthlyNet * remainingMonths * 100) / 100;
  return {
    score,
    explanations: [
      { feature: "ggr_30d", value: round4(f.ggr_30d), contribution: round4(monthlyNet * remainingMonths) },
      { feature: "expected_remaining_months", value: round4(remainingMonths), contribution: round4(monthlyNet) },
      { feature: "churn_risk", value: round4(churnRisk), contribution: round4(-monthlyNet * 12 * churnRisk) },
      { feature: "deposit_sum_30d", value: round4(f.deposit_sum_30d), contribution: 0 },
    ].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
  };
}

export function anomalyModel(f: PlayerFeatures): { score: number; explanations: Explanation[] } {
  const std = f.std_bet_amount > 0 ? f.std_bet_amount : Math.max(f.avg_bet_amount * 0.5, 1);
  const zAmount = f.avg_bet_amount > 0 ? Math.abs(f.last_bet_amount - f.avg_bet_amount) / std : 0;
  const burst = f.bets_last_hour > 20 ? (f.bets_last_hour - 20) / 10 : 0;
  const score = Math.min(0.99, 1 - Math.exp(-(zAmount / 3 + burst)));
  return {
    score: round4(score),
    explanations: [
      { feature: "last_bet_amount_zscore", value: round4(zAmount), contribution: round4(zAmount / 3) },
      { feature: "bets_last_hour", value: round4(f.bets_last_hour), contribution: round4(burst) },
    ].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
  };
}

export interface NextBestAction {
  offer_type: string;
  channel: string;
  bonus_type?: string;
  reason: string;
}
export function nextBestAction(
  f: PlayerFeatures, player: { churnRisk?: number | null; level?: number; points?: number },
): NextBestAction {
  const churn = player.churnRisk ?? 0;
  if (churn >= 0.7) return { offer_type: "cashback_retention", channel: "whatsapp", bonus_type: "cashback", reason: `churn_risk ${churn.toFixed(2)} >= 0.70` };
  if ((player.points ?? 0) >= 500) return { offer_type: "store_redemption_reminder", channel: "push", reason: "saldo de pontos resgatável >= 500" };
  if (f.deposit_count_total === 0 && f.bet_count_total > 0) return { offer_type: "first_deposit_bonus", channel: "email", bonus_type: "deposit_percent", reason: "apostou sem depositar (FTD pendente)" };
  if (f.bets_7d >= 20) return { offer_type: "tournament_invite", channel: "popup", reason: `bets_7d=${f.bets_7d} (engajado)` };
  if (f.days_since_last_session >= 3) return { offer_type: "come_back", channel: "email", reason: `sem sessão há ${Math.round(f.days_since_last_session)}d` };
  return { offer_type: "content", channel: "popup", reason: "sem sinal acionável — conteúdo" };
}

/** AUC (Mann-Whitney) para avaliar churn/ltv sobre rótulos conhecidos. */
export function auc(examples: Array<{ score: number; label: number }>): number {
  const pos = examples.filter((e) => e.label === 1);
  const neg = examples.filter((e) => e.label === 0);
  if (!pos.length || !neg.length) return 0;
  let wins = 0;
  for (const p of pos) for (const n of neg) {
    wins += p.score > n.score ? 1 : p.score === n.score ? 0.5 : 0;
  }
  return round4(wins / (pos.length * neg.length));
}

/** Alias usado pelos serviços: valida e devolve true (árvore já tipada). */
export function parseConditionTreeSafe(tree: unknown): true {
  validateConditionTree(tree);
  return true;
}

export function driftCheck(recent: number[], baseline: number[]): { drift: boolean; meanRecent: number; meanBaseline: number; delta: number } {
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const meanRecent = round4(mean(recent));
  const meanBaseline = round4(mean(baseline));
  const delta = round4(meanRecent - meanBaseline);
  return { drift: Math.abs(delta) > 0.15, meanRecent, meanBaseline, delta };
}
