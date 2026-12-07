/**
 * CX Suite — lógica de domínio pura (sem DB/Next), testável com Vitest.
 * Adaptada da spec para o CRM Multi: tenant = company_id, contato = lead.
 */

/* ------------------------------------------------------------------ SLA */
export const SLA_HOURS: Record<string, [number, number]> = {
  low: [8, 48],
  normal: [4, 24],
  high: [1, 8],
  urgent: [0.5, 4],
};

export function slaDue(priority: string, now: Date, plan = "free") {
  const [fr, res] = SLA_HOURS[priority] ?? SLA_HOURS.normal;
  const mult = plan === "enterprise" ? 0.5 : 1;
  return {
    firstResponseDue: new Date(now.getTime() + fr * mult * 3600_000),
    resolutionDue: new Date(now.getTime() + res * mult * 3600_000),
  };
}

/* ------------------------------------------------- embeddings / busca híbrida */
/** Provider mock determinístico (hash TF): usado sem chave de IA; com IA real
 *  (chat/ai.ts) o vetor pode ser trocado sem mudar o domínio. */
export const EMBED_DIM = 128;

export function tokenize(s: string): string[] {
  return (s || "").toLowerCase().match(/[a-zà-ÿ0-9]+/g) ?? [];
}

function fnvHash(t: string): number {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function embed(text: string): number[] {
  const v = new Array<number>(EMBED_DIM).fill(0);
  for (const t of tokenize(text)) v[fnvHash(t) % EMBED_DIM] += 1;
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export function cosine(a: number[], b: number[]): number {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  return a.reduce((acc, x, i) => acc + x * b[i], 0);
}

export function bm25Like(query: string, docText: string): number {
  const q = new Set(tokenize(query));
  const d = tokenize(docText);
  if (!d.length) return 0;
  let score = 0;
  for (const t of q) score += d.filter((x) => x === t).length / d.length;
  return score;
}

export function hybridScore(query: string, queryVec: number[], title: string, body: string, docVec?: number[]): number {
  return 0.6 * cosine(queryVec, docVec?.length ? docVec : embed(`${title} ${body}`)) + 0.4 * bm25Like(query, `${title} ${body}`);
}

/* --------------------------------------------------- DSL de roteamento (segura) */
/**
 * Gramática mínima e segura (sem eval):
 *   expr      := orExpr
 *   orExpr    := andExpr (OR andExpr)*
 *   andExpr   := notExpr (AND notExpr)*
 *   notExpr   := NOT notExpr | '(' expr ')' | comparison
 *   comparison:= field (==|!=|>|<|>=|<=) literal
 *   field     := ident ('.' ident)*
 *   literal   := 'string' | "string" | número | true|false|null
 */
type Tok =
  | { t: "ident"; v: string }
  | { t: "string"; v: string }
  | { t: "number"; v: number }
  | { t: "op"; v: string }
  | { t: "lparen" | "rparen" }
  | { t: "and" | "or" | "not" };

function lex(input: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "(") { toks.push({ t: "lparen" }); i++; continue; }
    if (c === ")") { toks.push({ t: "rparen" }); i++; continue; }
    if (c === "'" || c === '"') {
      const end = input.indexOf(c, i + 1);
      if (end < 0) throw new Error("string não fechada na regra");
      toks.push({ t: "string", v: input.slice(i + 1, end) });
      i = end + 1; continue;
    }
    const two = input.slice(i, i + 2);
    if (["==", "!=", ">=", "<="].includes(two)) { toks.push({ t: "op", v: two }); i += 2; continue; }
    if (c === ">" || c === "<") { toks.push({ t: "op", v: c }); i++; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(input.slice(i));
    if (word) {
      const w = word[0];
      const upper = w.toUpperCase();
      if (upper === "AND") toks.push({ t: "and" });
      else if (upper === "OR") toks.push({ t: "or" });
      else if (upper === "NOT") toks.push({ t: "not" });
      else toks.push({ t: "ident", v: w });
      i += w.length; continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(input.slice(i));
    if (num) { toks.push({ t: "number", v: Number(num[0]) }); i += num[0].length; continue; }
    throw new Error(`caractere inválido na regra: '${c}'`);
  }
  return toks;
}

type AstNode =
  | { kind: "and"; parts: AstNode[] }
  | { kind: "or"; parts: AstNode[] }
  | { kind: "not"; node: AstNode }
  | { kind: "cmp"; field: string; op: string; value: unknown };

export function parseCondition(input: string): AstNode {
  const toks = lex(input);
  let pos = 0;
  const peek = () => toks[pos];
  function parseOr(): AstNode {
    const parts = [parseAnd()];
    while (peek()?.t === "or") { pos++; parts.push(parseAnd()); }
    return parts.length === 1 ? parts[0] : { kind: "or", parts };
  }
  function parseAnd(): AstNode {
    const parts = [parseNot()];
    while (peek()?.t === "and") { pos++; parts.push(parseNot()); }
    return parts.length === 1 ? parts[0] : { kind: "and", parts };
  }
  function parseNot(): AstNode {
    if (peek()?.t === "not") { pos++; return { kind: "not", node: parseNot() }; }
    if (peek()?.t === "lparen") {
      pos++;
      const inner = parseOr();
      if (peek()?.t !== "rparen") throw new Error("')' esperado na regra");
      pos++;
      return inner;
    }
    return parseCmp();
  }
  function parseCmp(): AstNode {
    const fieldTok = toks[pos++];
    if (!fieldTok || fieldTok.t !== "ident") throw new Error("campo esperado na regra");
    if (fieldTok.v.split(".").some((p) => p.startsWith("_"))) throw new Error("campo privado não permitido");
    const opTok = toks[pos++];
    if (!opTok || opTok.t !== "op") throw new Error(`operador esperado após ${fieldTok.v}`);
    const valTok = toks[pos++];
    if (!valTok) throw new Error("valor esperado na regra");
    let value: unknown;
    if (valTok.t === "string" || valTok.t === "number") value = valTok.v;
    else if (valTok.t === "ident" && valTok.v === "true") value = true;
    else if (valTok.t === "ident" && valTok.v === "false") value = false;
    else if (valTok.t === "ident" && valTok.v === "null") value = null;
    else throw new Error("literal inválido na regra");
    return { kind: "cmp", field: fieldTok.v, op: opTok.v, value };
  }
  const ast = parseOr();
  if (pos !== toks.length) throw new Error("tokens excedentes na regra");
  return ast;
}

function resolveField(ctx: Record<string, unknown>, field: string): unknown {
  if (field in ctx) return ctx[field];
  let obj: unknown = ctx;
  for (const part of field.split(".")) {
    if (obj && typeof obj === "object" && part in (obj as Record<string, unknown>)) obj = (obj as Record<string, unknown>)[part];
    else return undefined;
  }
  return obj;
}

export function evalAst(node: AstNode, ctx: Record<string, unknown>): boolean {
  if (node.kind === "and" || node.kind === "or") {
    return node.kind === "and" ? node.parts.every((p) => evalAst(p, ctx)) : node.parts.some((p) => evalAst(p, ctx));
  }
  if (node.kind === "not") return !evalAst(node.node, ctx);
  const actual = resolveField(ctx, node.field);
  const v = node.value;
  switch (node.op) {
    case "==": return actual === v;
    case "!=": return actual !== v;
    case ">": return actual != null && (actual as number) > (v as number);
    case "<": return actual != null && (actual as number) < (v as number);
    case ">=": return actual != null && (actual as number) >= (v as number);
    case "<=": return actual != null && (actual as number) <= (v as number);
    default: return false;
  }
}

/** Valida + avalia condição de roteamento contra contexto do ticket. Lança em regra inválida. */
export function evalCondition(expr: string, ctx: Record<string, unknown>): boolean {
  return evalAst(parseCondition(expr), ctx);
}
export function validateCondition(expr: string): true {
  parseCondition(expr);
  return true;
}

/* ------------------------------------------------------------------ PII */
const CPF_RE = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?:\+?55\s?)?\(?\d{2}\)?[\s-]?\d{4,5}[\s-]?\d{4}\b/g;

export function redactPii(s: string): string {
  return (s || "").replace(CPF_RE, "[CPF]").replace(EMAIL_RE, "[EMAIL]").replace(PHONE_RE, "[PHONE]");
}

/* ------------------------------------------------------------- sentimento */
const POS = new Set(["bom", "ótimo", "otimo", "excelente", "obrigado", "feliz", "resolved", "great", "thanks", "resolveu"]);
const NEG = new Set(["ruim", "péssimo", "pessimo", "erro", "problema", "lento", "quebrado", "bad", "error", "reclamar"]);
export function sentimentOf(text: string): number {
  const toks = new Set(tokenize(text));
  let p = 0, n = 0;
  for (const t of toks) { if (POS.has(t)) p++; if (NEG.has(t)) n++; }
  const total = p + n;
  return total ? Math.round(((p - n) / total) * 1000) / 1000 : 0;
}

/* ------------------------------------------------------------ lead scoring */
export interface ScoringRuleLike { condition: Record<string, unknown>; points: number }
export const BEHAVIOR_POINTS: Record<string, number> = {
  email_open: 2, email_click: 5, pricing_visit: 15, page_view: 1, purchase: 20,
};

export function scoreLead(
  attrs: Record<string, unknown>,
  rules: ScoringRuleLike[],
  events: Array<{ type: string }> = [],
): number {
  let total = 0;
  for (const r of rules) {
    if (Object.entries(r.condition || {}).every(([k, v]) => attrs[k] === v)) total += r.points;
  }
  for (const e of events) total += BEHAVIOR_POINTS[e.type] ?? 0;
  return total;
}
export const MQL_THRESHOLD = 50;

/* --------------------------------------------------------------- segmentos */
export interface SegmentCondition { field: string; operator: string; value?: unknown }
export interface SegmentDefinition { op?: "AND" | "OR" | "NOT"; conditions?: Array<SegmentCondition | SegmentDefinition> }

export function evalSegment(definition: SegmentDefinition, ctx: Record<string, unknown>): boolean {
  if (!definition?.conditions?.length) return true;
  const results = definition.conditions.map((c) => {
    if ("conditions" in c) return evalSegment(c as SegmentDefinition, ctx);
    const cond = c as SegmentCondition;
    const actual = resolveField(ctx, cond.field);
    const v = cond.value;
    switch (cond.operator) {
      case "exists": return actual !== undefined && actual !== null;
      case "not_exists": return actual === undefined || actual === null;
      case "==": return actual === v;
      case "!=": return actual !== v;
      case "contains": return typeof actual === "string" && typeof v === "string" && actual.includes(v);
      case ">": return actual != null && (actual as number) > (v as number);
      case "<": return actual != null && (actual as number) < (v as number);
      case ">=": return actual != null && (actual as number) >= (v as number);
      case "<=": return actual != null && (actual as number) <= (v as number);
      case "in": return Array.isArray(v) && v.includes(actual as never);
      default: return false;
    }
  });
  const op = definition.op ?? "AND";
  if (op === "OR") return results.some(Boolean);
  if (op === "NOT") return !results.every(Boolean);
  return results.every(Boolean);
}

/* ------------------------------------------------------ atribuição / ROI / A-B */
export interface AttributionEvent { type: "touch" | "conversion"; campaign?: string; contact_id?: string; revenue?: number; ts?: number }

export function attributeRevenue(events: AttributionEvent[], model: "first" | "last" | "linear" = "last"): Record<string, number> {
  const touches = events.filter((e) => e.type === "touch");
  const convs = events.filter((e) => e.type === "conversion");
  const by: Record<string, number> = {};
  for (const cv of convs) {
    const cand = touches.filter((t) => t.contact_id === cv.contact_id && t.campaign);
    if (!cand.length) continue;
    const chosen = model === "linear" ? cand : [model === "first" ? cand.reduce((a, b) => ((a.ts ?? 0) <= (b.ts ?? 0) ? a : b)) : cand.reduce((a, b) => ((a.ts ?? 0) >= (b.ts ?? 0) ? a : b))];
    const share = (cv.revenue ?? 0) / chosen.length;
    for (const t of chosen) by[t.campaign as string] = (by[t.campaign as string] ?? 0) + share;
  }
  return by;
}

export function roi(revenue: number, cost: number): number {
  return Math.round((revenue - cost) * 100) / 100;
}

/** Teste z para duas proporções (frequentista). */
export function abTest(aN: number, aConv: number, bN: number, bConv: number) {
  if (!aN || !bN) return { winner: null as string | null, pValue: 1, significant: false, rateA: 0, rateB: 0, z: 0 };
  const pa = aConv / aN, pb = bConv / bN, p = (aConv + bConv) / (aN + bN);
  const se = Math.sqrt(p * (1 - p) * (1 / aN + 1 / bN)) || 1e-9;
  const z = (pb - pa) / se;
  // p-valor bicaudal via erfc (aproximação Abramowitz–Stegun 7.1.26 via erf)
  const pValue = Math.min(1, Math.max(0, erfc(Math.abs(z) / Math.SQRT2)));
  const winner = pb > pa ? "B" : pa > pb ? "A" : null;
  return {
    winner, pValue: Math.round(pValue * 1e6) / 1e6, significant: pValue < 0.05,
    rateA: Math.round(pa * 10000) / 10000, rateB: Math.round(pb * 10000) / 10000, z: Math.round(z * 1000) / 1000,
  };
}

function erfc(x: number): number {
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return poly * Math.exp(-x * x);
}

/* ----------------------------------------------------------------- templates */
export function renderTemplateVars(body: string, contact: { name?: string | null; email?: string | null; [k: string]: unknown }): string {
  let out = body || "";
  const vars: Record<string, unknown> = {
    "contact.first_name": (contact.name || "").split(" ")[0] ?? "",
    "contact.email": contact.email ?? "",
    first_name: (contact.name || "").split(" ")[0] ?? "",
    email: contact.email ?? "",
    ...contact,
  };
  for (const [k, v] of Object.entries(vars)) out = out.split(`{{${k}}}`).join(String(v ?? ""));
  return out;
}

export function inQuietHours(hour: number): boolean {
  return hour >= 22 || hour < 8;
}

/** Estratégia de atribuição pura: dado agentes {userId, capacity, openCount, skills} devolve o escolhido. */
export function pickAgent(
  strategy: string,
  agents: Array<{ userId: string; capacity: number; openCount: number; skills?: string[] }>,
  ctx: { tags?: string[]; channel?: string },
): string | null {
  if (!agents.length) return null;
  if (strategy === "skill_based") {
    const hit = agents.find((a) => (a.skills || []).some((s) => ctx.tags?.includes(s) || s === ctx.channel));
    if (hit) return hit.userId;
  }
  if (strategy === "least_busy" || strategy === "skill_based") {
    const avail = agents.filter((a) => a.openCount < a.capacity);
    const pool = avail.length ? avail : agents;
    return pool.reduce((best, a) => (a.openCount < best.openCount ? a : best)).userId;
  }
  // round_robin (aproximado pelo menor número de abertos — determinístico p/ testes)
  return agents.reduce((best, a) => (a.openCount < best.openCount ? a : best)).userId;
}
