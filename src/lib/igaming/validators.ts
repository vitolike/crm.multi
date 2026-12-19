import { z } from "zod";
import { validateConditionTree } from "./domain";

const uuidOpt = z.string().uuid().optional().nullable();
const record = z.record(z.unknown());

/** Árvore de condições (segmentos, regras, jornadas) — validada no domínio. */
export const conditionTreeSchema: z.ZodType<unknown> = z.lazy(() =>
  z.object({
    op: z.enum(["AND", "OR", "NOT"]).optional(),
    conditions: z.array(z.union([
      z.object({
        field: z.string().min(1).max(200),
        operator: z.enum(["==", "=", "!=", ">", "<", ">=", "<=", "in", "between", "contains", "matches_regex", "exists", "not_exists"]),
        value: z.unknown().optional(),
      }).passthrough(),
      conditionTreeSchema,
    ])).max(50),
  }).passthrough(),
);

export function parseConditionTree(raw: unknown, label = "conditions") {
  validateConditionTree(raw ?? { conditions: [] });
  return (raw ?? { conditions: [] }) as { op?: "AND" | "OR" | "NOT"; conditions: unknown[] };
}

export const actionSchema = z.object({
  type: z.string().min(1).max(60),
}).passthrough();
export const actionsSchema = z.array(actionSchema).max(20).default([]);

export const playerUpsertSchema = z.object({
  external_player_id: z.string().min(1).max(200).optional(),
  lead_id: uuidOpt,
  country: z.string().max(8).optional(),
  currency: z.string().max(8).optional(),
  language: z.string().max(16).optional(),
  timezone: z.string().max(64).optional(),
  kyc_status: z.string().max(30).optional(),
  vip_tier: z.string().max(40).optional(),
  tags: z.array(z.string().max(80)).max(50).optional(),
  attributes: record.optional(),
  consents: record.optional(),
});

export const playerPatchSchema = playerUpsertSchema.partial().extend({
  level: z.number().int().min(1).max(1000).optional(),
  self_excluded: z.boolean().optional(),
});

/* --------------------------------------------- ingestão (contrato spec v2) */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Aceita os DOIS formatos do contrato:
 *  - interno:  { event_id, type, player_id(uuid), payload, occurred_at }
 *  - spec v2:  { event_id, event_name, player_id(externo), properties, timestamp }
 * `player_id` não-UUID é tratado como external_player_id; nomes snake_case
 * comuns são mapeados para os tipos canônicos do catálogo (o resto passa
 * como evento customizado).
 */
const EVENT_NAME_ALIASES: Record<string, string> = {
  user_registered: "player.registered",
  deposit_completed: "deposit.completed",
  deposit_failed: "deposit.failed",
  login: "session.started",
  logout: "session.ended",
  bonus_expired: "bonus.expired",
};

export const eventIngestSchema = z.object({
  event_id: z.string().min(1).max(300),
  type: z.string().min(1).max(120).optional(),
  event_name: z.string().min(1).max(120).optional(),
  player_id: z.string().max(200).optional().nullable(),
  external_player_id: z.string().max(200).optional().nullable(),
  lead_id: uuidOpt,
  payload: record.default({}),
  properties: record.optional(),
  occurred_at: z.string().datetime().optional().nullable(),
  timestamp: z.string().datetime().optional().nullable(),
}).refine((d) => Boolean(d.type || d.event_name), {
  message: "type (ou event_name) é obrigatório", path: ["type"],
});

export type EventIngestInput = z.infer<typeof eventIngestSchema>;

export function normalizeEventInput(e: EventIngestInput) {
  const rawPlayerId = typeof e.player_id === "string" ? e.player_id.trim() : "";
  const playerId = rawPlayerId && UUID_RE.test(rawPlayerId) ? rawPlayerId : null;
  const externalPlayerId = e.external_player_id
    ?? (rawPlayerId && !playerId ? rawPlayerId : null);
  const rawType = e.type ?? e.event_name ?? "";
  return {
    eventId: e.event_id,
    type: EVENT_NAME_ALIASES[rawType] ?? rawType,
    playerId,
    externalPlayerId,
    leadId: e.lead_id ?? null,
    payload: (e.properties ?? e.payload ?? {}) as Record<string, unknown>,
    occurredAt: e.occurred_at ?? e.timestamp ?? null,
  };
}

/* ------------------------------------------------ spec v2: novos contratos */

export const messageInteractionSchema = z.object({
  player_id: uuidOpt,
  external_player_id: z.string().max(200).optional(),
  message_id: z.string().uuid().optional(),
  // case-insensitive: a spec usa "CLICKED", o domínio usa "clicked"
  action: z.string().min(1).max(30)
    .transform((s) => s.toLowerCase())
    .pipe(z.enum(["opened", "clicked", "delivered", "read", "dismissed", "converted"])),
  amount: z.number().min(0).optional(),
  timestamp: z.string().datetime().optional().nullable(),
  meta: record.default({}),
});

export const selfExcludeSchema = z.object({
  excluded: z.boolean().default(true),
  reason: z.string().max(500).optional(),
});

export const segmentImportSchema = z.object({
  name: z.string().min(1).max(200),
  // formData chega como string: "false" NÃO pode virar true (coerce.bool faria)
  overwrite: z.preprocess(
    (v) => (v == null || v === "" ? undefined
      : typeof v === "string" ? ["true", "1", "on"].includes(v.toLowerCase()) : v),
    z.boolean().default(false),
  ),
  expires_at: z.string().datetime().optional().nullable(),
});

export const blueprintCreateSchema = z.object({
  blueprint_key: z.enum(["onboarding", "engagement", "retention", "reactivation"]),
  name: z.string().min(1).max(200).optional(),
});

export const abDecideSchema = z.object({
  min_sample: z.number().int().min(1).max(100000).default(30),
  metric: z.enum(["open_rate", "ctr", "conv_rate"]).default("conv_rate"),
});

export const rfmRunSchema = z.object({
  window_days: z.number().int().min(1).max(365).default(30),
  // chunking p/ Vercel: cada chamada processa até `limit` jogadores; o cron
  // repete com next_offset até done=true (bases de milhões não cabem numa
  // function de 300s).
  limit: z.number().int().min(1).max(5000).default(500),
  offset: z.number().int().min(0).default(0),
});

export const agentInvokeSchema = z.object({
  tool: z.enum(["campaign_metrics", "player_summary", "draft_template", "suggest_segments"]),
  args: record.default({}),
});

export const journeyNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(["trigger", "condition", "delay", "ab_split", "action", "message", "wait_for_event", "end"]),
  config: record.default({}),
  next: z.string().max(100).nullable().optional(),
  next_true: z.string().max(100).nullable().optional(),
  next_false: z.string().max(100).nullable().optional(),
}).passthrough();

export const journeyDefinitionSchema = z.object({
  trigger: record.optional(),
  nodes: z.array(journeyNodeSchema).min(1).max(200),
  settings: record.optional(),
}).passthrough();

export const journeyCreateSchema = z.object({
  name: z.string().min(1).max(200),
  definition: journeyDefinitionSchema,
  schedule: record.default({}),
});

export const journeyPatchSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  definition: journeyDefinitionSchema.optional(),
  schedule: record.optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
});

export const ruleCreateSchema = z.object({
  name: z.string().min(1).max(200),
  event_type: z.string().min(1).max(120).default("*"),
  conditions: conditionTreeSchema.default({ conditions: [] }),
  actions: actionsSchema,
  else_actions: actionsSchema,
  accumulator: z.object({
    key: z.string().min(1).max(120).optional(),
    amount_field: z.string().max(120).optional(),
    amount: z.number().optional(),
    window: z.enum(["session", "day", "week", "lifetime"]).optional(),
    step: z.number().positive().optional(),
  }).passthrough().default({}),
  rate_limit: z.object({ max_per_day: z.number().int().positive().optional() }).passthrough().default({}),
  priority: z.number().int().default(100),
  is_active: z.boolean().default(true),
});

export const segmentCreateSchema = z.object({
  name: z.string().min(1).max(200),
  definition: conditionTreeSchema,
  is_dynamic: z.boolean().default(true),
});

export const templateCreateSchema = z.object({
  channel: z.enum(["email", "sms", "whatsapp", "telegram", "push", "popup", "inbox", "viber", "ivr"]),
  template_key: z.string().min(1).max(120),
  name: z.string().max(200).default(""),
  subject: z.string().max(500).default(""),
  body: z.string().max(20000).default(""),
});

export const templateRenderSchema = z.object({
  channel: z.string().max(30),
  template_key: z.string().max(120).optional(),
  subject: z.string().max(500).optional(),
  body: z.string().max(20000).optional(),
  player_id: uuidOpt,
  external_player_id: z.string().max(200).optional(),
});

export const sendMessageSchema = z.object({
  player_id: uuidOpt,
  external_player_id: z.string().max(200).optional(),
  channels: z.array(z.enum(["email", "sms", "whatsapp", "telegram", "push", "popup", "inbox", "viber", "ivr"])).min(1).max(8),
  template_key: z.string().max(120).optional(),
  subject: z.string().max(500).optional(),
  body: z.string().max(20000).optional(),
  category: z.enum(["marketing", "transactional"]).default("marketing"),
  meta: record.default({}),
});

export const bannerCreateSchema = z.object({
  name: z.string().min(2).max(120),
  slot: z.string().min(1).max(40).default("home"),
  segment_id: uuidOpt,
  title: z.string().max(200).default(""),
  subtitle: z.string().max(300).default(""),
  image_url: z.string().max(500).default(""),
  link_url: z.string().max(500).default(""),
  background_color: z.string().max(20).default(""),
  priority: z.number().int().default(0),
  starts_at: z.string().datetime().optional().nullable(),
  ends_at: z.string().datetime().optional().nullable(),
  is_active: z.boolean().default(true),
});

export const bannerPatchSchema = bannerCreateSchema.partial();

export const missionCreateSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.enum(["daily", "weekly", "seasonal", "lifetime"]).default("daily"),
  goal: z.object({
    event: z.string().min(1).max(120),
    amount_field: z.string().max(120).optional(),
    filter: record.optional(),
  }).passthrough(),
  target: z.number().positive(),
  reward_points: z.number().min(0).default(0),
  reward_bonus_template_id: uuidOpt,
  parent_mission_id: uuidOpt,
  claim_mode: z.enum(["auto", "manual"]).default("auto"),
  starts_at: z.string().datetime().optional().nullable(),
  ends_at: z.string().datetime().optional().nullable(),
  is_active: z.boolean().default(true),
});

export const levelCreateSchema = z.object({
  level: z.number().int().min(1).max(1000),
  xp_required: z.number().min(0),
  reward_points: z.number().min(0).default(0),
  badge: z.string().max(120).default(""),
});

export const tournamentCreateSchema = z.object({
  name: z.string().min(1).max(200),
  metric: z.enum(["max_bet", "max_multiplier", "rounds", "points"]).default("points"),
  entry_mode: z.enum(["auto", "optin", "segment"]).default("auto"),
  segment_id: uuidOpt,
  prizes: z.array(record).max(100).default([]),
  starts_at: z.string().datetime().optional().nullable(),
  ends_at: z.string().datetime().optional().nullable(),
  status: z.enum(["draft", "active", "cancelled"]).default("draft"),
});

export const medalCreateSchema = z.object({
  medal_key: z.string().min(1).max(120),
  name: z.string().min(1).max(200),
  description: z.string().max(1000).default(""),
  rule: record.default({}),
});

export const storeItemCreateSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.enum(["bonus", "free_spins", "physical", "merchandise", "points"]).default("bonus"),
  points_cost: z.number().min(0),
  stock: z.number().int().min(0).optional().nullable(),
  per_player_limit: z.number().int().min(1).optional().nullable(),
  validity_days: z.number().int().min(1).optional().nullable(),
  bonus_template_id: uuidOpt,
  bonus_amount: z.number().min(0).optional().nullable(),
  is_active: z.boolean().default(true),
});

export const redeemSchema = z.object({
  player_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(300),
  meta: record.default({}),
});

export const minigameCreateSchema = z.object({
  game_key: z.enum(["wheel", "scratch", "daily_box", "spin"]),
  name: z.string().min(1).max(200),
  prizes: z.array(z.object({
    key: z.string().min(1).max(80),
    label: z.string().max(120).default(""),
    weight: z.number().min(0),
    points: z.number().min(0).optional(),
    bonus_template_code: z.string().max(120).optional(),
    bonus_amount: z.number().min(0).optional(),
  }).passthrough()).min(1).max(50),
  daily_limit: z.number().int().min(0).default(1),
  cooldown_seconds: z.number().int().min(0).default(0),
  eligibility: record.default({}),
  is_active: z.boolean().default(true),
});

export const minigamePlaySchema = z.object({
  player_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(300).optional(),
});

export const bonusTemplateCreateSchema = z.object({
  code: z.string().min(1).max(120),
  name: z.string().max(200).default(""),
  bonus_type: z.enum(["cashback", "free_spins", "deposit_percent", "no_deposit", "tournament", "refund", "points"]).default("deposit_percent"),
  config: record.default({}),
  budget_total: z.number().min(0).optional().nullable(),
  daily_cap: z.number().min(0).optional().nullable(),
  is_active: z.boolean().default(true),
});

export const bonusGrantSchema = z.object({
  player_id: z.string().uuid().optional(),
  external_player_id: z.string().max(200).optional(),
  template_id: uuidOpt,
  template_code: z.string().max(120).optional(),
  grant_id: z.string().min(1).max(300),
  amount: z.number().positive().optional(),
  amount_strategy: z.enum(["fixed", "from_deposit", "dynamic"]).optional(),
  deposit_amount: z.number().min(0).optional(),
  campaign_ref: z.string().max(200).default(""),
  meta: record.default({}),
});

export const jackpotCreateSchema = z.object({
  name: z.string().min(1).max(200),
  jackpot_type: z.enum(["progressive", "fixed", "network", "local"]).default("progressive"),
  tier: z.enum(["mini", "minor", "major", "grand"]).default("major"),
  currency: z.string().max(8).default("BRL"),
  seed_amount: z.number().min(0).default(0),
  fixed_amount: z.number().min(0).optional().nullable(),
  player_contribution_pct: z.number().min(0).max(100).default(1),
  operator_contribution_pct: z.number().min(0).max(100).default(0),
  trigger_probability: z.number().min(0).max(1).default(0),
  min_win_amount: z.number().min(0).default(0),
  display_obfuscation: z.boolean().default(false),
  jurisdiction_limits: record.default({}),
});

export const jackpotContributeSchema = z.object({
  bet_id: z.string().min(1).max(300),
  player_id: uuidOpt,
  external_player_id: z.string().max(200).optional(),
  stake_amount: z.number().min(0),
  source: z.enum(["player", "operator", "seed"]).default("player"),
});

export const jackpotWinSchema = z.object({
  player_id: z.string().uuid(),
  bet_id: z.string().min(1).max(300),
});

export const pointsAdjustSchema = z.object({
  amount: z.number(),
  idempotency_key: z.string().min(1).max(300),
  reason: z.string().max(300).default("manual_adjust"),
});

export const aiScoreSchema = z.object({
  player_id: z.string().uuid().optional(),
  external_player_id: z.string().max(200).optional(),
  model_key: z.enum(["churn", "ltv", "next_best", "anomaly"]).optional(),
});

export const aiEvaluateSchema = z.object({
  model_key: z.enum(["churn", "ltv", "next_best", "anomaly"]).default("churn"),
  examples: z.array(z.object({ score: z.number(), label: z.union([z.literal(0), z.literal(1)]) })).min(1).max(5000),
});

export const aiModelCreateSchema = z.object({
  model_key: z.enum(["churn", "ltv", "next_best", "anomaly"]),
  version: z.string().min(1).max(40).default("1.0.0"),
  status: z.enum(["draft", "active", "archived"]).default("draft"),
  params: record.default({}),
  metrics: record.default({}),
});
