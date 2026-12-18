/**
 * Automação de CRM & Gamificação (spec v2) — lógica de domínio pura, testável.
 *
 * Cobre os blocos que a especificação acrescenta ao módulo iGaming (0011):
 *  - Segmentação RFM (scores 1–5 de Recência/Frequência/Valor + clusters);
 *  - Timeout de nós `wait_for_event` (retomada por evento OU por timeout);
 *  - Cool-down de reentrada em jornada;
 *  - Blueprints de jornada recomendados (Onboarding/Engajamento/Retenção/
 *    Reativação);
 *  - Métricas A/B por variante (abertura, CTR, conversão) + uplift vs.
 *    grupo de controle com teste z de duas proporções;
 *  - Parser de importação de segmento via CSV (schema + erros por linha);
 *  - Tracking de e-mail (pixel de abertura + link wrapping) — funções puras.
 */

import type { Ctx } from "./domain";

/* ------------------------------------------------------------------- RFM */

export interface RfmInput {
  /** Dias desde o último depósito/aposta (999 = nunca). */
  daysSinceLastActivity: number;
  /** Nº de depósitos (ou apostas) na janela. */
  activityCount: number;
  /** Soma depositada (ou GGR) na janela. */
  monetary: number;
  /** Dias da janela de frequência/valor (padrão 30). */
  windowDays?: number;
}

export interface RfmResult {
  r: number; f: number; m: number;
  /** Concatenação "rmf" ex.: "545". */
  score: string;
  cluster: RfmCluster;
}

export type RfmCluster =
  | "champions" | "loyal" | "potential" | "at_risk" | "hibernating" | "new";

/** Scores 1–5 por limiares fixos documentados (referência; ajustável via params no futuro). */
export function rfmScoreR(daysSinceLastActivity: number): number {
  const d = daysSinceLastActivity;
  if (d <= 1) return 5;
  if (d <= 3) return 4;
  if (d <= 7) return 3;
  if (d <= 14) return 2;
  return 1;
}

export function rfmScoreF(count: number): number {
  if (count >= 11) return 5;
  if (count >= 6) return 4;
  if (count >= 3) return 3;
  if (count >= 1) return 2;
  return 1;
}

export function rfmScoreM(monetary: number): number {
  if (monetary >= 2000) return 5;
  if (monetary >= 500) return 4;
  if (monetary >= 100) return 3;
  if (monetary > 0) return 2;
  return 1;
}

export function rfmClusterOf(r: number, f: number, m: number, neverActive: boolean): RfmCluster {
  if (neverActive) return "new";
  if (r >= 4 && f >= 4 && m >= 4) return "champions";
  if (r >= 3 && f >= 3 && m >= 3) return "loyal";
  if (r <= 2 && f >= 3 && m >= 3) return "at_risk"; // era valioso e frequente, caiu a atividade
  if (r <= 2 && m >= 4) return "at_risk";
  if (r >= 4 && (f <= 2 || m <= 2)) return "potential"; // recente mas pouco envolvido
  if (r === 1 && f <= 2 && m <= 2) return "hibernating";
  return "potential";
}

export function computeRfm(input: RfmInput & { neverActive?: boolean }): RfmResult {
  const r = rfmScoreR(input.daysSinceLastActivity);
  const f = rfmScoreF(input.activityCount);
  const m = rfmScoreM(input.monetary);
  return {
    r, f, m,
    score: `${r}${f}${m}`,
    cluster: rfmClusterOf(r, f, m, input.neverActive ?? (input.activityCount === 0 && input.monetary <= 0)),
  };
}

/* ------------------------------------------------- timeout / cool-down */

/** Timeout (ms) de um nó wait_for_event: timeout_seconds|minutes|hours|days ou timeout_at ISO. */
export function parseWaitTimeout(config: Ctx): number | null {
  const secs =
    (Number(config.timeout_seconds ?? 0) || 0)
    + (Number(config.timeout_minutes ?? 0) || 0) * 60
    + (Number(config.timeout_hours ?? 0) || 0) * 3600
    + (Number(config.timeout_days ?? 0) || 0) * 86400;
  if (secs > 0) return secs * 1000;
  if (typeof config.timeout_at === "string" && !Number.isNaN(Date.parse(config.timeout_at))) {
    const at = Date.parse(config.timeout_at);
    return at > 0 ? at : null;
  }
  return null;
}

/** Cool-down: bloqueia reentrada na mesma jornada antes de `cooldownHours`. */
export function journeyCooldownActive(
  lastEndedAt: Date | null | undefined, cooldownHours: number, now = new Date(),
): boolean {
  if (!(cooldownHours > 0) || !lastEndedAt) return false;
  return now.getTime() - lastEndedAt.getTime() < cooldownHours * 3600000;
}

/* ----------------------------------------------------------- blueprints */

export interface JourneyBlueprint {
  key: string;
  name: string;
  pillar: "onboarding" | "engagement" | "retention" | "reactivation";
  description: string;
  definition: {
    trigger?: Ctx;
    nodes: Array<Ctx & { id: string; type: string; config?: Ctx }>;
    settings?: Ctx;
    /** Agendamento (jornadas programadas): interval_hours/segment_id/next_run_at. */
    schedule?: Ctx;
  };
}

/**
 * Blueprints dos 4 pilares da spec (2.7). Templates de mensagem usam chaves
 * de template configuráveis (`template_key` placeholder) — o operador troca
 * pelos seus templates/provedores ao publicar.
 */
export const JOURNEY_BLUEPRINTS: JourneyBlueprint[] = [
  {
    key: "onboarding",
    name: "Onboarding — boas-vindas → FTD",
    pillar: "onboarding",
    description:
      "Cadastro → boas-vindas (e-mail/popup) → espera 24h por deposit_completed → " +
      "agradecimento com bônus (evento) OU lembrete FTD com bônus (timeout).",
    definition: {
      trigger: { type: "event", event: "player.registered" },
      settings: { journey_cooldown_hours: 720 },
      nodes: [
        { id: "trigger", type: "trigger", config: {} },
        {
          id: "welcome", type: "message",
          config: {
            channels: ["email", "popup"],
            template_key: "onboarding_welcome",
            subject: "Bem-vindo(a)! Seu bônus de boas-vindas está aqui",
            body: "Olá {{player.first_name}}, seja bem-vindo(a)! Deposite hoje e ganhe seu bônus de boas-vindas.",
            meta: { cta_url: "/deposit", cta_label: "Depositar agora" },
          },
        },
        {
          id: "wait_ftd", type: "wait_for_event",
          config: { event: "deposit.completed", timeout_hours: 24, next_timeout: "reminder" },
          next: "thanks",
        },
        {
          id: "thanks", type: "action",
          config: {
            actions: [
              { type: "grant_bonus", template_code: "FTD_BONUS", amount_strategy: "from_deposit", campaign_ref: "onboarding" },
              { type: "grant_points", amount: 50 },
            ],
          },
          next: "end_ok",
        },
        {
          id: "reminder", type: "message",
          config: {
            channels: ["email", "sms"],
            template_key: "onboarding_ftd_reminder",
            subject: "Seu bônus de boas-vindas expira em breve",
            body: "{{player.first_name}}, ainda falta pouco para seu primeiro depósito — use seu bônus de boas-vindas!",
            meta: { cta_url: "/deposit", cta_label: "Depositar agora" },
          },
          next: "end_reminder",
        },
        { id: "end_ok", type: "end", config: {} },
        { id: "end_reminder", type: "end", config: {} },
      ],
    },
  },
  {
    key: "engagement",
    name: "Engajamento — push contextual + missões",
    pillar: "engagement",
    description:
      "Após aposta liquidada, push/pop-up contextual (novidades, missão semanal) " +
      "para jogadores engajados (>= 3 apostas na janela).",
    definition: {
      trigger: { type: "event", event: "bet.settled" },
      settings: { journey_cooldown_hours: 12 },
      nodes: [
        { id: "trigger", type: "trigger", config: {} },
        {
          id: "engaged?", type: "condition",
          config: { definition: { op: "AND", conditions: [{ field: "bets_7d", operator: ">=", value: 3 }] } },
          next_true: "push", next_false: "end_skip",
        },
        {
          id: "push", type: "message",
          config: {
            channels: ["push", "popup"],
            template_key: "engagement_contextual",
            subject: "Suas missões semanais estão te esperando 🎯",
            body: "{{player.first_name}}, complete as missões desta semana e multiplique seus prêmios!",
            meta: { cta_url: "/missions", cta_label: "Ver missões" },
          },
          next: "end_ok",
        },
        { id: "end_skip", type: "end", config: {} },
        { id: "end_ok", type: "end", config: {} },
      ],
    },
  },
  {
    key: "retention",
    name: "Retenção — churn alto → oferta personalizada",
    pillar: "retention",
    description:
      "Gatilho churn.risk.detected (IA) ou churn_score > 0.7 → oferta de " +
      "cashback/rodadas grátis via e-mail + popup, com bônus de retenção.",
    definition: {
      trigger: { type: "event", event: "churn.risk.detected" },
      settings: { journey_cooldown_hours: 168 },
      nodes: [
        { id: "trigger", type: "trigger", config: {} },
        {
          id: "high?", type: "condition",
          config: { definition: { op: "AND", conditions: [{ field: "churn_risk", operator: ">=", value: 0.7 }] } },
          next_true: "offer", next_false: "end_low",
        },
        {
          id: "offer", type: "action",
          config: {
            actions: [
              {
                type: "send_message", channels: ["email", "popup"],
                template_key: "retention_cashback",
                subject: "Sentimos sua falta — cashback exclusivo 🎁",
                body: "{{player.first_name}}, preparamos um cashback especial para você voltar a jogar.",
                meta: { cta_url: "/casino", cta_label: "Jogar agora" },
              },
              { type: "grant_bonus", template_code: "RETENTION_CASHBACK", amount_strategy: "dynamic", campaign_ref: "retention" },
            ],
          },
          next: "end_ok",
        },
        { id: "end_low", type: "end", config: {} },
        { id: "end_ok", type: "end", config: {} },
      ],
    },
  },
  {
    key: "reactivation",
    name: "Reativação — inativo 30d → sequência multicanal",
    pillar: "reactivation",
    description:
      "Semanal (cron) sobre o segmento de inativos (> 30 dias): sequência " +
      "escalonada e-mail → SMS → push com oferta crescente. Anexar um " +
      "segmento (schedule.segment_id) evita varrer a base inteira.",
    definition: {
      trigger: { type: "schedule" },
      schedule: { interval_hours: 168 },
      settings: { journey_cooldown_hours: 720 },
      nodes: [
        { id: "trigger", type: "trigger", config: {} },
        {
          id: "inactive?", type: "condition",
          config: { definition: { op: "AND", conditions: [{ field: "days_since_last_deposit", operator: ">=", value: 30 }] } },
          next_true: "step1", next_false: "end_skip",
        },
        {
          id: "step1", type: "message",
          config: {
            channels: ["email"], template_key: "reactivation_email",
            subject: "Saudades! Veja o que separamos para você",
            body: "{{player.first_name}}, sua conta foi preparada com uma oferta especial.",
            meta: { cta_url: "/promotions", cta_label: "Ver oferta" },
          },
          next: "wait2",
        },
        { id: "wait2", type: "delay", config: { hours: 48 } },
        {
          id: "step2", type: "message",
          config: {
            channels: ["sms"], template_key: "reactivation_sms",
            body: "{{player.first_name}}, oferta exclusiva te espera: rodadas grátis ativas agora!",
          },
          next: "wait3",
        },
        { id: "wait3", type: "delay", config: { hours: 48 } },
        {
          id: "step3", type: "message",
          config: {
            channels: ["push", "popup"], template_key: "reactivation_push",
            subject: "Última chamada: sua oferta expira hoje",
            body: "Não perca: rodadas grátis + cashback esperam por você.",
            meta: { cta_url: "/promotions", cta_label: "Resgatar" },
          },
          next: "end_ok",
        },
        { id: "end_skip", type: "end", config: {} },
        { id: "end_ok", type: "end", config: {} },
      ],
    },
  },
];

export function getBlueprint(key: string): JourneyBlueprint | null {
  return JOURNEY_BLUEPRINTS.find((b) => b.key === key) ?? null;
}

/** Valida structuralmente um blueprint (ids únicos, arestas referenciam nós). */
export function validateBlueprint(def: JourneyBlueprint["definition"]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const node of def.nodes ?? []) {
    if (!node.id || ids.has(node.id)) errors.push(`id de nó inválido/duplicado: ${String(node.id)}`);
    ids.add(node.id);
    if (!node.type) errors.push(`nó ${node.id}: type obrigatório`);
  }
  // arestas podem apontar para nós declarados depois — validação com o set completo
  for (const node of def.nodes ?? []) {
    const cfg = (node.config ?? {}) as Ctx;
    for (const [field, edge] of Object.entries({ next: node.next, next_timeout: cfg.next_timeout, next_true: node.next_true, next_false: node.next_false })) {
      if (typeof edge === "string" && edge && !ids.has(edge)) {
        errors.push(`nó ${node.id}: ${field} aponta para nó inexistente (${edge})`);
      }
    }
  }
  return errors;
}

/* ---------------------------------------------------------- A/B + uplift */

export interface AbVariantCounters {
  variant: string;
  runs: number;
  sent: number;
  opened: number;
  clicked: number;
  converted: number;
}

export interface AbVariantMetrics extends AbVariantCounters {
  open_rate: number;
  ctr: number;
  conv_rate: number;
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 10000) / 10000 : 0);

export function abVariantMetrics(v: AbVariantCounters): AbVariantMetrics {
  return {
    ...v,
    open_rate: pct(v.opened, v.sent),
    ctr: pct(v.clicked, v.sent),
    conv_rate: pct(v.converted, v.runs),
  };
}

/** Aproximação da CDF normal padrão (Abramowitz–Stegun 7.1.26) — sem dependências. */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.7814779 + t * (-1.8212560 + t * 1.3302744))));
  return z > 0 ? 1 - p : p;
}

/** Teste z de duas proporções (variante vs. controle). Retorna z e p-valor bilateral. */
export function twoProportionZ(x1: number, n1: number, x2: number, n2: number): { z: number; p: number } {
  if (n1 <= 0 || n2 <= 0) return { z: 0, p: 1 };
  const p1 = x1 / n1; const p2 = x2 / n2;
  const pPool = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  if (se === 0) return { z: 0, p: 1 };
  const z = (p1 - p2) / se;
  return { z: Math.round(z * 10000) / 10000, p: Math.round(2 * (1 - normalCdf(Math.abs(z))) * 10000) / 10000 };
}

export interface AbDecisionInput {
  variants: AbVariantMetrics[];
  controlVariant?: string; // padrão "holdout"
  minSample?: number;      // mínimo de runs por variante para decidir
  metric?: "open_rate" | "ctr" | "conv_rate";
}

export interface AbDecision {
  winner: string | null;
  significant: boolean;
  z: number;
  p: number;
  uplift: number;         // métrica da vencedora - métrica do controle
  metric: string;
  min_sample: number;
  reason: string;
}

/**
 * Decide a variante vencedora: maior taxa da métrica entre A/B com amostra
 * mínima; significância (p < 0.05) vs. controle quando há controle com amostra.
 * Sem controle amostrado, decide pela métrica mas marca significant=false.
 */
export function pickAbWinner(input: AbDecisionInput): AbDecision {
  const control = input.controlVariant ?? "holdout";
  const minSample = input.minSample ?? 100;
  const metric = input.metric ?? "conv_rate";
  const eligible = input.variants.filter((v) => v.variant !== control && v.runs >= minSample);
  const ctrl = input.variants.find((v) => v.variant === control);
  const base: AbDecision = {
    winner: null, significant: false, z: 0, p: 1, uplift: 0, metric, min_sample: minSample,
    reason: "",
  };
  if (!eligible.length) {
    return { ...base, reason: `nenhuma variante A/B com amostra >= ${minSample}` };
  }
  const best = eligible.reduce((a, b) => ((b[metric] as number) > (a[metric] as number) ? b : a));
  const ctrlMetric = ctrl ? (ctrl[metric] as number) : 0;
  const hasControl = Boolean(ctrl && ctrl.runs >= minSample);
  const z = hasControl
    ? twoProportionZ(best.converted, best.runs, ctrl!.converted, ctrl!.runs).z
    : 0;
  const p = hasControl
    ? twoProportionZ(best.converted, best.runs, ctrl!.converted, ctrl!.runs).p
    : 1;
  return {
    winner: best.variant,
    significant: hasControl && p < 0.05,
    z, p,
    uplift: Math.round(((best[metric] as number) - ctrlMetric) * 10000) / 10000,
    metric, min_sample: minSample,
    reason: hasControl
      ? `melhor ${metric}=${best[metric]} vs controle ${ctrlMetric} (p=${p})`
      : `melhor ${metric}=${best[metric]} (sem controle amostrado)`,
  };
}

/* -------------------------------------------------- import CSV de segmento */

export interface SegmentCsvRow {
  line: number;
  externalPlayerId: string;
  extras: Ctx;
}
export interface SegmentCsvError { line: number; message: string }
export interface SegmentCsvParseResult {
  rows: SegmentCsvRow[];
  errors: SegmentCsvError[];
  header: string[];
  truncated: boolean;
}

const CSV_ID_COLUMNS = ["external_player_id", "player_id", "user_id", "id", "external_id"];

function detectDelimiter(firstLine: string): string {
  const counts: Array<[string, number]> = [";", "\t", "|", ","].map((d) => [d, firstLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = ""; let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/**
 * Parser de CSV de importação de segmento (spec 2.2.5): exige coluna de id
 * (external_player_id|player_id|user_id|id|external_id); demais colunas viram
 * atributos extras temporários por usuário. Linhas com erro não derrubam o
 * parse — viram `errors[]` com o número da linha.
 */
export function parseSegmentImportCsv(
  text: string, opts: { maxRows?: number } = {},
): SegmentCsvParseResult {
  const maxRows = opts.maxRows ?? 50000;
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const result: SegmentCsvParseResult = { rows: [], errors: [], header: [], truncated: false };
  if (lines.length < 2) {
    result.errors.push({ line: 1, message: "CSV vazio ou sem linhas de dados (cabeçalho esperado)" });
    return result;
  }
  const delim = detectDelimiter(lines[0]);
  const header = splitCsvLine(lines[0], delim).map((h) => h.toLowerCase().replace(/^"|"$/g, ""));
  result.header = header;
  const idIdx = header.findIndex((h) => CSV_ID_COLUMNS.includes(h));
  if (idIdx < 0) {
    result.errors.push({
      line: 1,
      message: `coluna de id obrigatória (${CSV_ID_COLUMNS.join("|")}) não encontrada no cabeçalho`,
    });
    return result;
  }
  const extraIdx = header.map((h, i) => [h, i] as const).filter(([h, i]) => i !== idIdx && h && !CSV_ID_COLUMNS.includes(h));
  for (let li = 1; li < lines.length; li++) {
    if (result.rows.length >= maxRows) { result.truncated = true; break; }
    const lineNo = li + 1;
    const cells = splitCsvLine(lines[li], delim);
    const id = (cells[idIdx] ?? "").replace(/^"|"$/g, "").trim();
    if (!id) { result.errors.push({ line: lineNo, message: "id vazio" }); continue; }
    if (id.length > 200) { result.errors.push({ line: lineNo, message: "id excede 200 caracteres" }); continue; }
    const extras: Ctx = {};
    for (const [name, idx] of extraIdx) extras[name] = (cells[idx] ?? "").trim();
    result.rows.push({ line: lineNo, externalPlayerId: id, extras });
  }
  return result;
}

/* ------------------------------------------------- tracking de e-mail */

const TRACKED_MARKER = "/igaming/track/";

/**
 * Envelopa o corpo HTML do e-mail para tracking (spec 2.4.1):
 *  - link wrapping: todo href http(s) passa por /track/{messageId}/click?to=…;
 *  - pixel de abertura 1×1 anexado ao final.
 * Corpo sem HTML (texto puro) não é alterado (não há onde pendurar o pixel).
 * Idempotente: links já rastreados não são re-wrapados.
 */
export function trackEmailBody(body: string, messageId: string, baseUrl: string): string {
  if (!body || !body.includes("<")) return body;
  const base = baseUrl.replace(/\/+$/, "");
  const clickBase = `${base}/api/v1/igaming/track/${messageId}/click?to=`;
  const wrapped = body.replace(/href="(https?:\/\/[^"]+)"/gi, (whole, url: string) => {
    if (url.includes(TRACKED_MARKER)) return whole;
    return `href="${clickBase}${encodeURIComponent(url)}"`;
  });
  if (wrapped.includes("<img")) {
    // pixel só se ainda não houver um de tracking deste message
    if (!wrapped.includes(`${TRACKED_MARKER}${messageId}/open`)) {
      return `${wrapped}<img src="${base}/api/v1/igaming/track/${messageId}/open" width="1" height="1" alt="" style="display:block;border:0"/>`;
    }
    return wrapped;
  }
  return `${wrapped}<img src="${base}/api/v1/igaming/track/${messageId}/open" width="1" height="1" alt="" style="display:block;border:0"/>`;
}