import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  igAccumulators, igAutomationRules, igEvents, igJourneyEventLog, igJourneys,
  igJourneyRuns, igLevels, igMedals, igMinigamePlays, igMinigames, igMissions, igPlayerMedals,
  igPlayerMissions, igPlayers, igRedemptions, igRuleExecutions, igSegments, igStoreItems,
  igTournamentEntries, igTournaments,
  type IgPlayerRow,
} from "@/db/schema";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import {
  accumulatorMilestoneCrossed, computeDelayUntil, deterministicVariant, evalConditionTree,
  levelForXp, periodKey, seededRng, tournamentCandidate, weightedPick,
  type ConditionTree, type Ctx, parseConditionTreeSafe,
} from "./domain";
import {
  applyLedger, audit, buildPlayerContext, getPlayer, grantBonus, grantPoints,
  moneyStr, num, recordEventOnly, resolveTemplate, round4, sendPlayerMessage,
  type Exec,
} from "./core";

// parseConditionTree pode lançar em árvore inválida já validada na escrita;
// aqui toleramos (árvore vazia = casa tudo) para não derrubar o pipeline.
function safeTree(raw: unknown): ConditionTree {
  try { parseConditionTreeSafe(raw); } catch { return { conditions: [] }; }
  return (raw ?? { conditions: [] }) as ConditionTree;
}

/* ------------------------------------------------------------- ações (M1) */
export interface ActionSource {
  sourceKey: string; // base de idempotência: rule:{id}:{eventId} | journey:{runId}:{node}
  eventType?: string;
  journeyRunId?: string | null;
}

export async function executeActions(
  companyId: string, actor: string, player: IgPlayerRow,
  actions: unknown[], source: ActionSource, dryRun = false,
): Promise<Array<Record<string, unknown>>> {
  const effects: Array<Record<string, unknown>> = [];
  let current = player;
  for (let i = 0; i < actions.length; i++) {
    const action = (actions[i] ?? {}) as Ctx;
    const type = String(action.type ?? "");
    const idem = `${source.sourceKey}:action:${i}:${type}`;
    try {
      if (dryRun) {
        effects.push({ index: i, type, ok: true, dry_run: true, ...dryPreview(action) });
        continue;
      }
      if (type === "grant_points") {
        const amount = num(action.amount);
        if (!(amount !== 0)) throw unprocessable("grant_points.amount inválido");
        // débito (amount<0) também passa pelo ledger com trava de saldo
        const r = await grantPoints(companyId, actor, current.id, amount, idem, "automation_action", source.sourceKey);
        effects.push({ index: i, type, ok: true, amount, balance_after: r.balanceAfter, duplicate: r.duplicate });
      } else if (type === "grant_bonus") {
        const amount = action.amount != null ? num(action.amount) : undefined;
        const grantId = String(action.grant_id ?? idem);
        const r = await grantBonus(companyId, actor, {
          playerId: current.id,
          templateId: (action.template_id as string) ?? null,
          templateCode: (action.template_code as string) ?? null,
          grantId, amount,
          amountStrategy: (action.amount_strategy as "dynamic" | undefined) ?? undefined,
          depositAmount: action.deposit_amount != null ? num(action.deposit_amount) : undefined,
          campaignRef: String(action.campaign_ref ?? source.sourceKey),
        });
        effects.push({ index: i, type, ok: true, bonus_id: r.bonus.id, grant_id: grantId, amount: num(r.bonus.amount), duplicate: r.duplicate });
      } else if (type === "send_message" || type === "message") {
        const channels = Array.isArray(action.channels) ? (action.channels as string[]) : ["popup"];
        const r = await sendPlayerMessage(companyId, actor, current, {
          channels,
          templateKey: (action.template_key as string) ?? undefined,
          subject: (action.subject as string) ?? undefined,
          body: (action.body as string) ?? undefined,
          category: action.category === "transactional" ? "transactional" : "marketing",
          journeyRunId: source.journeyRunId ?? undefined,
        });
        effects.push({ index: i, type, ok: r.delivered, channel: r.channel, attempts: r.attempts });
      } else if (type === "add_tag") {
        const tag = String(action.tag ?? action.value ?? "");
        if (!tag) throw unprocessable("add_tag.tag obrigatório");
        const tags = Array.from(new Set([...(current.tags ?? []), tag]));
        const [row] = await db.update(igPlayers).set({ tags, updatedAt: new Date() }).where(eq(igPlayers.id, current.id)).returning();
        current = row;
        effects.push({ index: i, type, ok: true, tag, tags });
      } else if (type === "set_attribute") {
        const key = String(action.key ?? "");
        if (!key) throw unprocessable("set_attribute.key obrigatório");
        const attributes = { ...((current.attributes ?? {}) as Ctx), [key]: action.value };
        const [row] = await db.update(igPlayers).set({ attributes, updatedAt: new Date() }).where(eq(igPlayers.id, current.id)).returning();
        current = row;
        effects.push({ index: i, type, ok: true, key, value: action.value });
      } else if (type === "start_journey") {
        const journeyId = String(action.journey_id ?? "");
        const r = await enrollJourney(companyId, actor, journeyId, current.id);
        effects.push({ index: i, type, ok: true, run_id: r.run.id, duplicate: r.duplicate });
      } else if (type === "emit_event") {
        const evType = String(action.event ?? action.event_type ?? "");
        if (!evType) throw unprocessable("emit_event.event obrigatório");
        const row = await recordEventOnly(companyId, {
          eventId: `internal:${idem}`, type: evType, playerId: current.id,
          payload: { ...(action.payload as Ctx ?? {}), source: source.sourceKey },
        });
        effects.push({ index: i, type, ok: true, event_id: row.eventId });
      } else {
        effects.push({ index: i, type, ok: false, error: `ação não suportada: ${type}` });
      }
    } catch (err) {
      effects.push({ index: i, type, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return effects;
}

function dryPreview(action: Ctx): Ctx {
  const out: Ctx = {};
  for (const k of ["amount", "template_code", "template_id", "channels", "template_key", "tag", "key", "value", "journey_id"]) {
    if (action[k] !== undefined) out[k] = action[k];
  }
  return out;
}

/* --------------------------------------------------------------- segmentos */
export async function evaluateSegmentMembers(
  companyId: string, definition: unknown, limit = 5000,
): Promise<{ memberIds: string[]; tree: ConditionTree }> {
  const tree = safeTree(definition);
  const players = await db.select().from(igPlayers)
    .where(eq(igPlayers.companyId, companyId)).limit(limit);
  const members: string[] = [];
  for (const p of players) {
    const { ctx } = await buildPlayerContext(companyId, p);
    if (evalConditionTree(tree, ctx)) members.push(p.id);
  }
  return { memberIds: members, tree };
}

export async function evaluateAndStoreSegment(companyId: string, segmentId: string) {
  const seg = (await db.select().from(igSegments)
    .where(and(eq(igSegments.id, segmentId), eq(igSegments.companyId, companyId))).limit(1))[0];
  if (!seg) throw notFound("Segmento");
  const { memberIds } = await evaluateSegmentMembers(companyId, seg.definition);
  const [row] = await db.update(igSegments).set({
    memberPlayerIds: memberIds, memberCount: memberIds.length,
    evaluatedAt: new Date(), updatedAt: new Date(),
  }).where(eq(igSegments.id, segmentId)).returning();
  return row;
}

export async function segmentContainsPlayer(companyId: string, segmentId: string, playerId: string): Promise<boolean> {
  const seg = (await db.select().from(igSegments)
    .where(and(eq(igSegments.id, segmentId), eq(igSegments.companyId, companyId))).limit(1))[0];
  if (!seg) return false;
  if (!seg.isDynamic) return (seg.memberPlayerIds ?? []).includes(playerId);
  const player = await getPlayer(companyId, playerId);
  const { ctx } = await buildPlayerContext(companyId, player);
  return evalConditionTree(safeTree(seg.definition), ctx);
}

/* ------------------------------------------------------------ jornadas (M1) */
export interface JourneyDefinition {
  trigger?: Ctx;
  nodes: Array<Ctx & { id: string; type: string; config?: Ctx }>;
  settings?: Ctx;
}

export function journeyDef(journey: typeof igJourneys.$inferSelect): JourneyDefinition {
  return (journey.definition ?? { nodes: [] }) as unknown as JourneyDefinition;
}

function nextNodeId(def: JourneyDefinition, node: Ctx, fallbackIndex: number): string | null {
  const byId = (id: unknown) => (typeof id === "string" && def.nodes.some((n) => n.id === id) ? id : null);
  return byId(node.next) ?? byId((node.config as Ctx | undefined)?.next)
    ?? (fallbackIndex + 1 < def.nodes.length ? def.nodes[fallbackIndex + 1].id : null);
}

export interface EngineResult {
  state: "active" | "waiting" | "completed" | "failed";
  currentNodeId: string | null;
  variant: string | null;
  context: Ctx;
  path: Array<Record<string, unknown>>;
  nextRunAt: Date | null;
  waitingForEvent: string | null;
}

/** Motor da jornada: executa até bloquear (delay/wait) ou terminar. */
export async function runJourneyEngine(
  companyId: string, actor: string,
  run: { id: string | null; journeyId: string; journey: typeof igJourneys.$inferSelect; player: IgPlayerRow; variant: string | null; context: Ctx; currentNodeId: string | null },
  opts: { dryRun?: boolean; dryPlayerCtx?: Ctx } = {},
): Promise<EngineResult> {
  const def = journeyDef(run.journey);
  const nodes = def.nodes ?? [];
  const byId = new Map(nodes.map((n, i) => [n.id, { node: n, index: i }]));
  const byIdx: Record<number, string> = {};
  nodes.forEach((n, i) => { byIdx[i] = n.id; });
  const built = opts.dryRun
    ? { ctx: opts.dryPlayerCtx ?? {}, lead: null }
    : await buildPlayerContext(companyId, run.player);
  const ctx: Ctx = { ...built.ctx, ...(opts.dryRun ? {} : (run.context.event_payload as Ctx ?? {})) };
  const evt = (run.context.event_payload as Ctx | undefined)?.event as Ctx | undefined;
  if (evt) ctx.event = evt;
  const context: Ctx = { ...run.context };
  const effects: Array<Record<string, unknown>> = Array.isArray(context.effects) ? [...(context.effects as Array<Record<string, unknown>>)] : [];
  const path: Array<Record<string, unknown>> = [];
  let variant = run.variant;
  let currentId: string | null = run.currentNodeId ?? nodes[0]?.id ?? null;
  const startedAt = Date.now();

  const settings = (def.settings ?? {}) as Ctx;
  const percentB = num(settings.percent_b ?? 50);
  const holdout = num(settings.holdout_percent ?? 0);

  for (let step = 0; step < 100 && currentId; step++) {
    const entry = byId.get(currentId);
    if (!entry) { currentId = null; break; }
    const { node, index } = entry;
    const config = (node.config ?? {}) as Ctx;
    const seqNext = index + 1 < nodes.length ? nodes[index + 1].id : null;
    const pick = (explicit: unknown) =>
      (typeof explicit === "string" && byId.has(explicit) ? explicit : null) ?? seqNext;
    const rec: Record<string, unknown> = { node_id: node.id, type: node.type, step };

    if (node.type === "trigger") {
      path.push({ ...rec, result: "trigger" });
      currentId = pick(node.next);
    } else if (node.type === "condition") {
      const tree = safeTree(config.definition ?? config.conditions ?? config);
      const matched = evalConditionTree(tree, ctx);
      path.push({ ...rec, result: matched ? "true" : "false" });
      currentId = matched ? pick(node.next_true ?? config.next_true) : pick(node.next_false ?? config.next_false);
    } else if (node.type === "ab_split") {
      if (!variant) {
        const v = deterministicVariant(run.player.externalPlayerId, run.journeyId, percentB, holdout);
        variant = v.variant;
      }
      path.push({ ...rec, result: variant });
      if (variant === "holdout") currentId = pick(node.next_holdout ?? config.next_holdout);
      else if (variant === "B") currentId = pick(node.next_b ?? config.next_b);
      else currentId = pick(node.next_a ?? config.next_a);
      if (!currentId) currentId = pick(node.next);
    } else if (node.type === "delay") {
      const d = computeDelayUntil(config, new Date(), run.player.timezone);
      path.push({ ...rec, result: d.waitForNextSession ? "wait_next_session" : "delayed", resume_at: d.resumeAt?.toISOString() ?? null });
      const next = pick(node.next);
      context.effects = effects;
      return {
        state: "waiting", currentNodeId: next, variant, context, path,
        nextRunAt: d.resumeAt, waitingForEvent: d.waitForNextSession ? "session.started" : null,
      };
    } else if (node.type === "wait_for_event") {
      const ev = String(config.event ?? config.event_type ?? "");
      path.push({ ...rec, result: `waiting:${ev}`, effects: undefined });
      const next = pick(node.next);
      context.effects = effects;
      return { state: "waiting", currentNodeId: next, variant, context, path, nextRunAt: null, waitingForEvent: ev || null };
    } else if (node.type === "action") {
      const acts = Array.isArray(config.actions) ? config.actions : [];
      const eff = await executeActions(companyId, actor, run.player, acts, {
        sourceKey: `journey:${run.id ?? "simulate"}:${node.id}`,
        journeyRunId: run.id ?? undefined,
      }, opts.dryRun);
      effects.push(...eff.map((e) => ({ node_id: node.id, ...e })));
      path.push({ ...rec, result: "action", effects: eff });
      currentId = pick(node.next);
    } else if (node.type === "message") {
      if (opts.dryRun) {
        effects.push({ node_id: node.id, type: "message", ok: true, dry_run: true, channels: config.channels ?? ["popup"] });
        path.push({ ...rec, result: "message_dry" });
      } else {
        const r = await sendPlayerMessage(companyId, actor, run.player, {
          channels: Array.isArray(config.channels) ? (config.channels as string[]) : ["popup"],
          templateKey: (config.template_key as string) ?? undefined,
          subject: (config.subject as string) ?? undefined,
          body: (config.body as string) ?? undefined,
          category: config.category === "transactional" ? "transactional" : "marketing",
          journeyRunId: run.id ?? undefined,
          meta: { journey_id: run.journeyId, ...(config.meta as Ctx ?? {}) },
        });
        effects.push({ node_id: node.id, type: "message", ok: r.delivered, channel: r.channel, attempts: r.attempts });
        path.push({ ...rec, result: r.delivered ? "sent" : "failed", channel: r.channel });
      }
      currentId = pick(node.next);
    } else if (node.type === "end") {
      path.push({ ...rec, result: "end" });
      currentId = null;
    } else {
      path.push({ ...rec, result: "unknown_node" });
      currentId = pick(node.next);
    }
    if (Date.now() - startedAt > 25000) throw unprocessable("Jornada excedeu o orçamento de execução.");
  }
  context.effects = effects;
  return {
    state: currentId ? "failed" : "completed", currentNodeId: null, variant,
    context, path, nextRunAt: null, waitingForEvent: null,
  };
}

export async function enrollJourney(
  companyId: string, actor: string, journeyId: string, playerId: string,
  opts: { defer?: boolean; allowDraft?: boolean } = {},
): Promise<{ run: typeof igJourneyRuns.$inferSelect; duplicate: boolean }> {
  const journey = (await db.select().from(igJourneys)
    .where(and(eq(igJourneys.id, journeyId), eq(igJourneys.companyId, companyId))).limit(1))[0];
  if (!journey) throw notFound("Jornada");
  if (journey.status !== "published" && !opts.allowDraft) {
    throw unprocessable(`Jornada não publicada (status=${journey.status}).`);
  }
  const player = await getPlayer(companyId, playerId);
  const existing = (await db.select().from(igJourneyRuns)
    .where(and(eq(igJourneyRuns.journeyId, journeyId), eq(igJourneyRuns.playerId, playerId))).limit(50))
    .find((r) => r.state === "active" || r.state === "waiting");
  if (existing) return { run: existing, duplicate: true };
  const def = journeyDef(journey);
  let run;
  try {
    const [row] = await db.insert(igJourneyRuns).values({
      companyId, journeyId, playerId, state: "active",
      currentNodeId: def.nodes[0]?.id ?? null, context: {},
    }).returning();
    run = row;
  } catch {
    const again = (await db.select().from(igJourneyRuns)
      .where(and(eq(igJourneyRuns.journeyId, journeyId), eq(igJourneyRuns.playerId, playerId))).limit(50))
      .find((r) => r.state === "active" || r.state === "waiting");
    if (again) return { run: again, duplicate: true };
    throw conflict("Execução ativa duplicada da jornada para o jogador.");
  }
  await audit(companyId, actor, "journey.enrolled", "journey_run", run.id, { journey_id: journeyId, player_id: playerId });
  if (!opts.defer) {
    const processed = await processJourneyRun(companyId, actor, run.id);
    return { run: processed, duplicate: false };
  }
  return { run, duplicate: false };
}

export async function processJourneyRun(
  companyId: string, actor: string, runId: string,
  eventPayload?: Ctx,
) {
  const run = (await db.select().from(igJourneyRuns)
    .where(and(eq(igJourneyRuns.id, runId), eq(igJourneyRuns.companyId, companyId))).limit(1))[0];
  if (!run) throw notFound("Execução de jornada");
  const journey = (await db.select().from(igJourneys).where(eq(igJourneys.id, run.journeyId)).limit(1))[0];
  if (!journey) throw notFound("Jornada");
  const player = await getPlayer(companyId, run.playerId);
  const context: Ctx = { ...(run.context as Ctx) };
  if (eventPayload) context.event_payload = { event: eventPayload };
  const result = await runJourneyEngine(companyId, actor, {
    id: run.id, journeyId: run.journeyId, journey, player,
    variant: run.variant, context, currentNodeId: run.currentNodeId,
  });
  const [updated] = await db.update(igJourneyRuns).set({
    state: result.state, currentNodeId: result.currentNodeId, variant: result.variant,
    context: result.context, nextRunAt: result.nextRunAt, waitingForEvent: result.waitingForEvent,
    endedAt: result.state === "completed" || result.state === "failed" ? new Date() : undefined,
    updatedAt: new Date(),
  }).where(eq(igJourneyRuns.id, runId)).returning();
  for (const p of result.path) {
    await db.insert(igJourneyEventLog).values({
      companyId, runId, nodeId: String(p.node_id ?? ""), eventType: String(p.type ?? "step"),
      payload: p,
    });
  }
  if (result.state === "completed" || result.state === "failed") {
    await audit(companyId, actor, `journey.${result.state}`, "journey_run", runId, {
      journey_id: run.journeyId, variant: result.variant, steps: result.path.length,
    });
  }
  return updated;
}

export async function simulateJourney(
  companyId: string, journeyId: string, sample = 20,
): Promise<{ journey_id: string; sampled: number; results: Array<Record<string, unknown>> }> {
  const journey = (await db.select().from(igJourneys)
    .where(and(eq(igJourneys.id, journeyId), eq(igJourneys.companyId, companyId))).limit(1))[0];
  if (!journey) throw notFound("Jornada");
  const players = await db.select().from(igPlayers)
    .where(eq(igPlayers.companyId, companyId)).orderBy(asc(igPlayers.createdAt)).limit(sample);
  const results: Array<Record<string, unknown>> = [];
  for (const player of players) {
    const { ctx } = await buildPlayerContext(companyId, player);
    const r = await runJourneyEngine(companyId, "simulate", {
      id: null, journeyId, journey, player, variant: null, context: {}, currentNodeId: null,
    }, { dryRun: true, dryPlayerCtx: ctx });
    results.push({
      player_id: player.id, external_player_id: player.externalPlayerId,
      state: r.state, variant: r.variant, waiting_for_event: r.waitingForEvent,
      path: r.path.map((p) => ({ node: p.node_id, type: p.type, result: p.result })),
      planned_effects: r.context.effects ?? [],
    });
  }
  return { journey_id: journeyId, sampled: results.length, results };
}

export async function handleWaitingResumes(
  companyId: string, actor: string, playerId: string, eventType: string, payload: Ctx,
): Promise<number> {
  const runs = await db.select().from(igJourneyRuns)
    .where(and(eq(igJourneyRuns.companyId, companyId), eq(igJourneyRuns.playerId, playerId), eq(igJourneyRuns.state, "waiting")));
  let resumed = 0;
  for (const run of runs) {
    if (run.waitingForEvent && run.waitingForEvent !== eventType) continue;
    await db.update(igJourneyRuns).set({ state: "active", waitingForEvent: null, updatedAt: new Date() })
      .where(eq(igJourneyRuns.id, run.id));
    await processJourneyRun(companyId, actor, run.id, payload);
    resumed++;
  }
  return resumed;
}

export async function triggerJourneysOnEvent(
  companyId: string, actor: string, playerId: string, eventType: string,
): Promise<Array<Record<string, unknown>>> {
  const journeys = await db.select().from(igJourneys)
    .where(and(eq(igJourneys.companyId, companyId), eq(igJourneys.status, "published")));
  const out: Array<Record<string, unknown>> = [];
  for (const j of journeys) {
    const trigger = (journeyDef(j).trigger ?? {}) as Ctx;
    if (trigger.type !== "event") continue;
    const ev = String(trigger.event ?? trigger.event_type ?? "");
    if (ev !== eventType && ev !== "*") continue;
    const r = await enrollJourney(companyId, actor, j.id, playerId);
    out.push({ journey_id: j.id, run_id: r.run.id, duplicate: r.duplicate, state: r.run.state });
  }
  return out;
}

/* ---------------------------------------------------- automation rules (M1) */
export async function processAutomationRules(
  companyId: string, actor: string,
  event: typeof igEvents.$inferSelect, player: IgPlayerRow,
): Promise<Array<Record<string, unknown>>> {
  const rules = await db.select().from(igAutomationRules)
    .where(and(eq(igAutomationRules.companyId, companyId), eq(igAutomationRules.isActive, true)))
    .orderBy(asc(igAutomationRules.priority), asc(igAutomationRules.createdAt));
  const payload = (event.payload ?? {}) as Ctx;
  const out: Array<Record<string, unknown>> = [];
  for (const rule of rules) {
    if (rule.eventType !== "*" && rule.eventType !== event.type) continue;
    const [done] = await db.select({ id: igRuleExecutions.id }).from(igRuleExecutions)
      .where(and(eq(igRuleExecutions.companyId, companyId), eq(igRuleExecutions.ruleId, rule.id), eq(igRuleExecutions.eventId, event.eventId))).limit(1);
    if (done) continue;

    const { ctx } = await buildPlayerContext(companyId, player);
    ctx.event = payload;
    ctx.event_type = event.type;

    // Acumulador (janela + period key a partir de occurred_at)
    const accCfg = (rule.accumulator ?? {}) as Ctx;
    let crossed = true;
    if (typeof accCfg.key === "string" && accCfg.key) {
      const window = String(accCfg.window ?? "lifetime");
      const pKey = window === "session"
        ? `session:${String(payload.session_id ?? "default")}`
        : periodKey(window, event.occurredAt);
      const inc = accCfg.amount_field
        ? num(payload[String(accCfg.amount_field)])
        : accCfg.amount != null ? num(accCfg.amount) : 1;
      const [acc] = await db.select().from(igAccumulators)
        .where(and(eq(igAccumulators.companyId, companyId), eq(igAccumulators.playerId, player.id), eq(igAccumulators.accKey, accCfg.key), eq(igAccumulators.periodKey, pKey))).limit(1);
      const prev = acc ? num(acc.value) : 0;
      const next = round4(prev + inc);
      if (acc) {
        await db.update(igAccumulators).set({ value: moneyStr(next), updatedAt: new Date() }).where(eq(igAccumulators.id, acc.id));
      } else {
        await db.insert(igAccumulators).values({
          companyId, playerId: player.id, ruleId: rule.id, accKey: accCfg.key,
          windowSec: window, periodKey: pKey, value: moneyStr(next),
        });
      }
      ctx.accumulator = next;
      ctx.accumulator_prev = prev;
      ctx[`accumulator.${accCfg.key}`] = next;
      crossed = accCfg.step != null
        ? accumulatorMilestoneCrossed(prev, next, num(accCfg.step))
        : true;
    }

    const matchedConditions = evalConditionTree(safeTree(rule.conditions), ctx);
    let matched = matchedConditions && crossed;
    let effects: Array<Record<string, unknown>> = [];
    const rateLimit = (rule.rateLimit ?? {}) as Ctx;
    const maxPerDay = rateLimit.max_per_day != null ? num(rateLimit.max_per_day) : null;
    if (matched && maxPerDay != null) {
      const since = new Date(); since.setHours(0, 0, 0, 0);
      const todays = await db.select({ id: igRuleExecutions.id }).from(igRuleExecutions)
        .where(and(eq(igRuleExecutions.companyId, companyId), eq(igRuleExecutions.ruleId, rule.id), eq(igRuleExecutions.playerId, player.id)));
      void since;
      // contagem simples do dia via created_at em memória (referência)
      const all = await db.select({ createdAt: igRuleExecutions.createdAt }).from(igRuleExecutions)
        .where(and(eq(igRuleExecutions.companyId, companyId), eq(igRuleExecutions.ruleId, rule.id), eq(igRuleExecutions.playerId, player.id)));
      const countToday = all.filter((r) => r.createdAt >= since).length;
      void todays;
      if (countToday >= maxPerDay) {
        matched = false;
        effects = [{ type: "rate_limited", ok: false, max_per_day: maxPerDay }];
      }
    }
    if (!effects.length) {
      if (matched) {
        effects = await executeActions(companyId, actor, player, (rule.actions ?? []) as unknown[], {
          sourceKey: `rule:${rule.id}:${event.eventId}`, eventType: event.type,
        });
      } else if (crossed) {
        effects = await executeActions(companyId, actor, player, (rule.elseActions ?? []) as unknown[], {
          sourceKey: `rule:${rule.id}:${event.eventId}:else`, eventType: event.type,
        });
      }
    }
    await db.insert(igRuleExecutions).values({
      companyId, ruleId: rule.id, eventId: event.eventId, playerId: player.id,
      matched, effects,
    });
    await audit(companyId, actor, "rule.executed", "automation_rule", rule.id, {
      event_id: event.eventId, event_type: event.type, player_id: player.id,
      matched, effects: effects.map((e) => ({ type: e.type, ok: e.ok })),
    });
    out.push({ rule_id: rule.id, name: rule.name, matched, effects });
  }
  return out;
}

/* ------------------------------------------------------- missões e níveis */
function missionPeriod(mission: typeof igMissions.$inferSelect, date: Date): string {
  return periodKey(mission.kind, date);
}
function missionPeriodEnd(kind: string, from: Date): Date {
  const d = new Date(from);
  if (kind === "daily") { d.setUTCHours(24, 0, 0, 0); return d; }
  if (kind === "weekly") { d.setUTCDate(d.getUTCDate() + (8 - ((d.getUTCDay() + 6) % 7))); d.setUTCHours(0, 0, 0, 0); return d; }
  if (kind === "seasonal") { const q = Math.floor(d.getUTCMonth() / 3); return new Date(Date.UTC(d.getUTCFullYear(), (q + 1) * 3, 1)); }
  return new Date(from.getTime() + 365 * 86400000);
}

export async function ensurePlayerMission(
  companyId: string, mission: typeof igMissions.$inferSelect, playerId: string, date = new Date(),
) {
  if (mission.parentMissionId) {
    const parentDone = (await db.select().from(igPlayerMissions)
      .where(and(eq(igPlayerMissions.missionId, mission.parentMissionId), eq(igPlayerMissions.playerId, playerId))))
      .some((pm) => pm.status === "claimed" || pm.status === "completed");
    if (!parentDone) return null;
  }
  const pKey = missionPeriod(mission, date);
  const [existing] = await db.select().from(igPlayerMissions)
    .where(and(eq(igPlayerMissions.missionId, mission.id), eq(igPlayerMissions.playerId, playerId), eq(igPlayerMissions.periodKey, pKey))).limit(1);
  if (existing) return existing;
  const [row] = await db.insert(igPlayerMissions).values({
    companyId, missionId: mission.id, playerId, periodKey: pKey,
    expiresAt: mission.endsAt ?? missionPeriodEnd(mission.kind, date),
  }).returning();
  return row;
}

export async function claimPlayerMission(
  companyId: string, actor: string, playerMissionId: string,
): Promise<{ mission: typeof igPlayerMissions.$inferSelect; duplicate: boolean }> {
  const pm = (await db.select().from(igPlayerMissions)
    .where(and(eq(igPlayerMissions.id, playerMissionId), eq(igPlayerMissions.companyId, companyId))).limit(1))[0];
  if (!pm) throw notFound("Missão do jogador");
  if (pm.status === "claimed") return { mission: pm, duplicate: true };
  if (pm.expiresAt && pm.expiresAt < new Date()) {
    await db.update(igPlayerMissions).set({ status: "expired", updatedAt: new Date() }).where(eq(igPlayerMissions.id, pm.id));
    throw unprocessable("Missão expirada — não pode ser reivindicada.");
  }
  const mission = (await db.select().from(igMissions).where(eq(igMissions.id, pm.missionId)).limit(1))[0];
  if (!mission) throw notFound("Missão");
  if (num(pm.progress) < num(mission.target)) {
    throw unprocessable(`Progresso ${num(pm.progress)} < meta ${num(mission.target)}.`);
  }
  if (num(mission.rewardPoints) > 0) {
    await grantPoints(companyId, actor, pm.playerId, num(mission.rewardPoints),
      `missionclaim:${pm.id}`, "mission", mission.id);
  }
  let bonusId: string | null = null;
  if (mission.rewardBonusTemplateId) {
    const b = await grantBonus(companyId, actor, {
      playerId: pm.playerId, templateId: mission.rewardBonusTemplateId,
      grantId: `mission:${pm.id}`, campaignRef: `mission:${mission.id}`,
    });
    bonusId = b.bonus.id;
  }
  const [row] = await db.update(igPlayerMissions)
    .set({ status: "claimed", claimedAt: new Date(), updatedAt: new Date() })
    .where(eq(igPlayerMissions.id, pm.id)).returning();
  await audit(companyId, actor, "mission.claimed", "player_mission", pm.id, {
    mission_id: mission.id, player_id: pm.playerId, points: num(mission.rewardPoints), bonus_id: bonusId,
  });
  await awardMedals(companyId, actor, pm.playerId, "mission", { mission_id: mission.id });
  // cadeia: libera filhas
  const children = await db.select().from(igMissions)
    .where(and(eq(igMissions.companyId, companyId), eq(igMissions.parentMissionId, mission.id), eq(igMissions.isActive, true)));
  for (const child of children) await ensurePlayerMission(companyId, child, pm.playerId);
  return { mission: row, duplicate: false };
}

export async function progressMissions(
  companyId: string, actor: string, event: typeof igEvents.$inferSelect, playerId: string,
): Promise<Array<Record<string, unknown>>> {
  const missions = await db.select().from(igMissions)
    .where(and(eq(igMissions.companyId, companyId), eq(igMissions.isActive, true)));
  const payload = (event.payload ?? {}) as Ctx;
  const out: Array<Record<string, unknown>> = [];
  for (const mission of missions) {
    const goal = (mission.goal ?? {}) as Ctx;
    if (goal.event !== event.type) continue;
    if (mission.startsAt && event.occurredAt < mission.startsAt) continue;
    if (mission.endsAt && event.occurredAt > mission.endsAt) continue;
    const filter = (goal.filter ?? {}) as Ctx;
    const filterOk = Object.entries(filter).every(([k, v]) => {
      const actual = k.includes(".") ? k.split(".").reduce<unknown>((a, p) => (a && typeof a === "object" ? (a as Ctx)[p] : undefined), payload) : payload[k];
      return Array.isArray(v) ? v.includes(actual as never) : actual === v;
    });
    if (!filterOk) continue;
    const pm = await ensurePlayerMission(companyId, mission, playerId, event.occurredAt);
    if (!pm) continue;
    if (pm.status === "claimed" || pm.status === "expired") continue;
    const inc = goal.amount_field ? num(payload[String(goal.amount_field)]) : 1;
    const progress = round4(num(pm.progress) + inc);
    const completed = progress >= num(mission.target);
    const [row] = await db.update(igPlayerMissions).set({
      progress: moneyStr(progress),
      status: completed ? (mission.claimMode === "auto" ? "claimed" : "completed") : "in_progress",
      claimedAt: completed && mission.claimMode === "auto" ? new Date() : undefined,
      updatedAt: new Date(),
    }).where(eq(igPlayerMissions.id, pm.id)).returning();
    out.push({ mission_id: mission.id, player_mission_id: pm.id, progress, target: num(mission.target), status: row.status });
    await audit(companyId, actor, "mission.progress", "player_mission", pm.id, {
      mission_id: mission.id, event_id: event.eventId, inc, progress,
    });
    if (completed && mission.claimMode === "auto") {
      // claimPlayerMission revalida e credita (idempotente); claimedAt já setado não bloqueia
      await db.update(igPlayerMissions).set({ status: "completed", claimedAt: null }).where(eq(igPlayerMissions.id, pm.id));
      await claimPlayerMission(companyId, actor, pm.id);
    }
  }
  return out;
}

const DEFAULT_LEVEL_XP = [0, 100, 300, 600, 1000, 1500, 2200, 3000, 4000, 5500];

export async function applyXp(
  companyId: string, actor: string, playerId: string, gained: number,
): Promise<{ oldLevel: number; newLevel: number; xp: number; leveledUp: boolean }> {
  if (!(gained > 0)) {
    const p = await getPlayer(companyId, playerId);
    return { oldLevel: p.level, newLevel: p.level, xp: num(p.xp), leveledUp: false };
  }
  return db.transaction(async (tx) => {
    const t = tx as unknown as Exec;
    const [player] = await t.select().from(igPlayers)
      .where(and(eq(igPlayers.id, playerId), eq(igPlayers.companyId, companyId))).for("update").limit(1);
    if (!player) throw notFound("Jogador");
    const xp = round4(num(player.xp) + gained);
    const rows = await t.select().from(igLevels).where(eq(igLevels.companyId, companyId)).orderBy(asc(igLevels.level));
    const levels = rows.length
      ? rows.map((r) => ({ level: r.level, xpRequired: num(r.xpRequired) }))
      : DEFAULT_LEVEL_XP.map((xpRequired, i) => ({ level: i + 1, xpRequired }));
    const info = levelForXp(xp, levels);
    const newLevel = info?.level ?? player.level;
    await t.update(igPlayers).set({ xp: moneyStr(xp), level: newLevel, updatedAt: new Date() })
      .where(eq(igPlayers.id, player.id));
    const rewards: Array<Record<string, unknown>> = [];
    for (let lvl = player.level + 1; lvl <= newLevel; lvl++) {
      const cfg = rows.find((r) => r.level === lvl);
      const reward = cfg ? num(cfg.rewardPoints) : 0;
      if (reward > 0) {
        await applyLedger(companyId, actor, player.id, {
          account: "points", amount: reward, idempotencyKey: `levelup:${player.id}:${lvl}`,
          referenceType: "level_up", referenceId: String(lvl),
        }, t);
      }
      rewards.push({ level: lvl, reward_points: reward, badge: cfg?.badge ?? "" });
    }
    await audit(companyId, actor, "player.xp", "player", player.id, {
      gained, xp, from_level: player.level, to_level: newLevel,
    }, t);
    return { oldLevel: player.level, newLevel, xp, leveledUp: newLevel > player.level };
  }).then(async (r) => {
    if (r.leveledUp) {
      await awardMedals(companyId, actor, playerId, "level", { level: r.newLevel });
      await recordEventOnly(companyId, {
        eventId: `levelup:${playerId}:${r.newLevel}:${Date.now()}`,
        type: "level.up", playerId, payload: { level: r.newLevel, xp: r.xp },
      }).catch(() => undefined);
    }
    return r;
  });
}

/* ---------------------------------------------------------------- medalhas */
export async function awardMedals(
  companyId: string, actor: string, playerId: string,
  trigger: "event" | "level" | "mission" | "tournament",
  ctxExtra: Ctx = {},
): Promise<Array<Record<string, unknown>>> {
  const medals = await db.select().from(igMedals).where(eq(igMedals.companyId, companyId));
  if (!medals.length) return [];
  const player = await getPlayer(companyId, playerId);
  const { ctx } = await buildPlayerContext(companyId, player);
  Object.assign(ctx, ctxExtra);
  ctx.event = ctxExtra.event ?? ctx.event;
  const out: Array<Record<string, unknown>> = [];
  for (const medal of medals) {
    const rule = (medal.rule ?? {}) as Ctx;
    if (String(rule.on ?? "") !== trigger) continue;
    let ok = false;
    if (trigger === "event") {
      ok = (rule.event == null || rule.event === ctxExtra.event_type)
        && evalConditionTree(safeTree(rule.conditions ?? {}), ctx);
    } else if (trigger === "level") {
      ok = player.level >= num(rule.min_level ?? 1);
    } else if (trigger === "mission") {
      const claimed = (await db.select({ id: igPlayerMissions.id }).from(igPlayerMissions)
        .where(and(eq(igPlayerMissions.companyId, companyId), eq(igPlayerMissions.playerId, playerId), eq(igPlayerMissions.status, "claimed")))).length;
      ok = claimed >= num(rule.count ?? 1);
    } else if (trigger === "tournament") {
      ok = ctxExtra.position != null && num(ctxExtra.position) <= num(rule.max_position ?? 1);
    }
    if (!ok) continue;
    const [existing] = await db.select().from(igPlayerMedals)
      .where(and(eq(igPlayerMedals.medalId, medal.id), eq(igPlayerMedals.playerId, playerId))).limit(1);
    if (existing) continue;
    const [row] = await db.insert(igPlayerMedals).values({ companyId, medalId: medal.id, playerId }).returning();
    out.push({ medal_id: medal.id, medal_key: medal.medalKey, player_medal_id: row.id });
    await audit(companyId, actor, "medal.awarded", "player_medal", row.id, {
      medal_key: medal.medalKey, player_id: playerId, trigger,
    });
  }
  return out;
}

/* --------------------------------------------------------------- torneios */
export async function ensureTournamentEntry(
  companyId: string, actor: string, tournament: typeof igTournaments.$inferSelect,
  playerId: string, force = false,
) {
  const [existing] = await db.select().from(igTournamentEntries)
    .where(and(eq(igTournamentEntries.tournamentId, tournament.id), eq(igTournamentEntries.playerId, playerId))).limit(1);
  if (existing) return existing;
  if (!force) {
    if (tournament.entryMode === "optin") return null;
    if (tournament.entryMode === "segment" && tournament.segmentId) {
      // importa dinamicamente p/ evitar ciclo com segmentos (mesmo módulo ok)
      const segOk = await segmentContainsPlayer(companyId, tournament.segmentId, playerId);
      if (!segOk) return null;
    }
  }
  const [row] = await db.insert(igTournamentEntries).values({
    companyId, tournamentId: tournament.id, playerId,
  }).returning();
  await audit(companyId, actor, "tournament.joined", "tournament_entry", row.id, {
    tournament_id: tournament.id, player_id: playerId,
  });
  return row;
}

const TOURNAMENT_EVENTS: Record<string, string[]> = {
  max_bet: ["bet.placed", "bet.settled"],
  max_multiplier: ["bet.settled"],
  rounds: ["bet.settled"],
  points: ["bet.placed", "bet.settled"],
};

export async function progressTournaments(
  companyId: string, actor: string, event: typeof igEvents.$inferSelect, playerId: string,
): Promise<Array<Record<string, unknown>>> {
  const tournaments = await db.select().from(igTournaments)
    .where(and(eq(igTournaments.companyId, companyId), eq(igTournaments.status, "active")));
  const payload = (event.payload ?? {}) as Ctx;
  const out: Array<Record<string, unknown>> = [];
  for (const t of tournaments) {
    if (!(TOURNAMENT_EVENTS[t.metric] ?? []).includes(event.type)) continue;
    if (t.startsAt && event.occurredAt < t.startsAt) continue;
    if (t.endsAt && event.occurredAt > t.endsAt) continue;
    const cand = tournamentCandidate(t.metric, payload);
    if (!cand) continue;
    const entry = await ensureTournamentEntry(companyId, actor, t, playerId);
    if (!entry) continue;
    const score = cand.mode === "max"
      ? Math.max(num(entry.score), cand.value)
      : round4(num(entry.score) + cand.value);
    const [row] = await db.update(igTournamentEntries).set({
      score: moneyStr(score), entryCount: entry.entryCount + 1,
      lastEventAt: event.occurredAt, updatedAt: new Date(),
    }).where(eq(igTournamentEntries.id, entry.id)).returning();
    out.push({ tournament_id: t.id, score: num(row.score), entry_count: row.entryCount });
  }
  return out;
}

export async function tournamentLeaderboard(companyId: string, tournamentId: string, limit = 100) {
  const entries = await db.select().from(igTournamentEntries)
    .where(and(eq(igTournamentEntries.companyId, companyId), eq(igTournamentEntries.tournamentId, tournamentId)));
  const sorted = entries.sort((a, b) =>
    num(b.score) - num(a.score)
    || a.createdAt.getTime() - b.createdAt.getTime()
    || (a.playerId < b.playerId ? -1 : 1));
  const players = new Map<string, IgPlayerRow>();
  const rows = await Promise.all(sorted.slice(0, limit).map(async (e, i) => {
    if (!players.has(e.playerId)) players.set(e.playerId, await getPlayer(companyId, e.playerId));
    const p = players.get(e.playerId)!;
    return {
      rank: i + 1, player_id: e.playerId, external_player_id: p.externalPlayerId,
      score: num(e.score), entry_count: e.entryCount, last_event_at: e.lastEventAt,
    };
  }));
  const positionOf = (pid: string) => {
    const idx = sorted.findIndex((e) => e.playerId === pid);
    return idx >= 0 ? idx + 1 : null;
  };
  return { rows, total: sorted.length, positionOf };
}

export async function finishTournament(
  companyId: string, actor: string, tournamentId: string,
): Promise<Record<string, unknown>> {
  const t = (await db.select().from(igTournaments)
    .where(and(eq(igTournaments.id, tournamentId), eq(igTournaments.companyId, companyId))).limit(1))[0];
  if (!t) throw notFound("Torneio");
  if (t.status === "finished") return { tournament_id: t.id, status: "finished", already_finished: true };
  if (t.status === "cancelled") throw unprocessable("Torneio cancelado não pode ser encerrado.");
  const { rows } = await tournamentLeaderboard(companyId, t.id, 10000);
  const prizes = (t.prizes ?? []) as Array<Ctx>;
  const payouts: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const prize = prizes.find((p) => row.rank >= num(p.from ?? 0) && row.rank <= num(p.to ?? 0));
    if (!prize) continue;
    let points = 0; let bonusId: string | null = null;
    if (num(prize.points) > 0) {
      const r = await grantPoints(companyId, actor, row.player_id, num(prize.points),
        `tournament:${t.id}:prize:${row.player_id}`, "tournament", t.id);
      points = num(prize.points);
      void r;
    }
    if (prize.bonus_template_id || prize.bonus_template_code) {
      const b = await grantBonus(companyId, actor, {
        playerId: row.player_id,
        templateId: (prize.bonus_template_id as string) ?? null,
        templateCode: (prize.bonus_template_code as string) ?? null,
        grantId: `tournament:${t.id}:${row.player_id}`,
        amount: prize.bonus_amount != null ? num(prize.bonus_amount) : undefined,
        campaignRef: `tournament:${t.id}`,
      });
      bonusId = b.bonus.id;
    }
    payouts.push({ rank: row.rank, player_id: row.player_id, points, bonus_id: bonusId });
    await awardMedals(companyId, actor, row.player_id, "tournament", { position: row.rank });
  }
  await db.update(igTournaments).set({ status: "finished", updatedAt: new Date() }).where(eq(igTournaments.id, t.id));
  await audit(companyId, actor, "tournament.finished", "tournament", t.id, { payouts: payouts.length });
  return { tournament_id: t.id, status: "finished", payouts_count: payouts.length, payouts };
}

/* --------------------------------------------------- loja de recompensas */
export async function redeemItem(
  companyId: string, actor: string, itemId: string,
  input: { playerId: string; idempotencyKey: string; meta?: Ctx },
) {
  const [dup] = await db.select().from(igRedemptions)
    .where(and(eq(igRedemptions.companyId, companyId), eq(igRedemptions.idempotencyKey, input.idempotencyKey))).limit(1);
  if (dup) return { redemption: dup, duplicate: true };
  return db.transaction(async (tx) => {
    const t = tx as unknown as Exec;
    const [item] = await t.select().from(igStoreItems)
      .where(and(eq(igStoreItems.id, itemId), eq(igStoreItems.companyId, companyId))).for("update").limit(1);
    if (!item) throw notFound("Item");
    if (!item.isActive) throw unprocessable("Item inativo.");
    if (item.stock != null && item.stock <= 0) throw unprocessable("Item esgotado.");
    if (item.perPlayerLimit != null) {
      const mine = await t.select({ id: igRedemptions.id }).from(igRedemptions)
        .where(and(eq(igRedemptions.companyId, companyId), eq(igRedemptions.itemId, itemId), eq(igRedemptions.playerId, input.playerId), ));
      const active = await t.select().from(igRedemptions)
        .where(and(eq(igRedemptions.companyId, companyId), eq(igRedemptions.itemId, itemId), eq(igRedemptions.playerId, input.playerId)));
      const count = active.filter((r) => r.status !== "cancelled").length;
      void mine;
      if (count >= item.perPlayerLimit) throw unprocessable("Limite de resgates por jogador atingido.");
    }
    const [redemption] = await t.insert(igRedemptions).values({
      companyId, playerId: input.playerId, itemId, pointsSpent: item.pointsCost,
      status: "pending", idempotencyKey: input.idempotencyKey, meta: input.meta ?? {},
    }).returning();
    // débito atômico: applyLedger trava jogador e recusa saldo negativo
    await applyLedger(companyId, actor, input.playerId, {
      account: "points", amount: -num(item.pointsCost),
      idempotencyKey: `redeem:${redemption.id}`, referenceType: "redemption", referenceId: redemption.id,
    }, t);
    if (item.stock != null) {
      await t.update(igStoreItems).set({ stock: item.stock - 1, updatedAt: new Date() }).where(eq(igStoreItems.id, itemId));
    }
    let bonusId: string | null = null;
    let status = redemption.status;
    if ((item.kind === "bonus" || item.kind === "free_spins") && item.bonusTemplateId) {
      const b = await grantBonus(companyId, actor, {
        playerId: input.playerId, templateId: item.bonusTemplateId,
        grantId: `redemption:${redemption.id}`,
        amount: item.bonusAmount != null ? num(item.bonusAmount) : undefined,
        campaignRef: `store:${itemId}`,
      }, t);
      bonusId = b.bonus.id;
      status = "fulfilled";
    }
    const [row] = await t.update(igRedemptions)
      .set({ bonusId: bonusId ?? undefined, status: status as typeof redemption.status, updatedAt: new Date() })
      .where(eq(igRedemptions.id, redemption.id)).returning();
    await audit(companyId, actor, "store.redeemed", "redemption", redemption.id, {
      item_id: itemId, player_id: input.playerId, points: num(item.pointsCost), bonus_id: bonusId,
    }, t);
    return { redemption: row, duplicate: false };
  });
}

/* ------------------------------------------------------------- minijogos */
export async function playMinigame(
  companyId: string, actor: string, gameKey: string,
  input: { playerId: string; idempotencyKey?: string },
) {
  const game = (await db.select().from(igMinigames)
    .where(and(eq(igMinigames.companyId, companyId), eq(igMinigames.gameKey, gameKey))).limit(1))[0]
    ?? (await db.select().from(igMinigames)
      .where(and(eq(igMinigames.id, gameKey), eq(igMinigames.companyId, companyId))).limit(1))[0];
  if (!game) throw notFound("Minijogo");
  if (!game.isActive) throw unprocessable("Minijogo inativo.");
  const player = await getPlayer(companyId, input.playerId);
  const idem = input.idempotencyKey ?? `minigame:${player.id}:${game.gameKey}:${crypto.randomUUID()}`;
  const [dup] = await db.select().from(igMinigamePlays)
    .where(and(eq(igMinigamePlays.companyId, companyId), eq(igMinigamePlays.idempotencyKey, idem))).limit(1);
  if (dup) return { play: dup, prize: null, duplicate: true };

  const eligibility = (game.eligibility ?? {}) as Ctx;
  if (eligibility.min_level != null && player.level < num(eligibility.min_level)) {
    throw unprocessable(`Nível mínimo ${num(eligibility.min_level)} não atingido (atual ${player.level}).`);
  }
  if (eligibility.segment_definition) {
    const { ctx } = await buildPlayerContext(companyId, player);
    if (!evalConditionTree(safeTree(eligibility.segment_definition), ctx)) {
      throw unprocessable("Jogador inelegível para este minijogo (segmento).");
    }
  }
  const since = new Date(); since.setHours(0, 0, 0, 0);
  const todays = await db.select().from(igMinigamePlays)
    .where(and(eq(igMinigamePlays.companyId, companyId), eq(igMinigamePlays.playerId, player.id), eq(igMinigamePlays.minigameId, game.id)))
    .orderBy(desc(igMinigamePlays.createdAt)).limit(50);
  const todayCount = todays.filter((p) => p.createdAt >= since).length;
  if (game.dailyLimit >= 0 && todayCount >= game.dailyLimit) {
    throw unprocessable(`Limite diário (${game.dailyLimit}) atingido.`);
  }
  if (game.cooldownSeconds > 0 && todays[0]) {
    const waitMs = todays[0].createdAt.getTime() + game.cooldownSeconds * 1000 - Date.now();
    if (waitMs > 0) throw unprocessable(`Cooldown ativo: aguarde ${Math.ceil(waitMs / 1000)}s.`);
  }

  const seed = crypto.randomUUID();
  const rng = seededRng(`${seed}:${player.id}:${game.gameKey}`);
  const prizes = (game.prizes ?? []) as Array<Ctx & { key: string; weight: number }>;
  const prize = weightedPick(prizes, (p) => num(p.weight), rng());
  if (!prize) throw unprocessable("Minijogo sem prêmios configurados.");
  const [play] = await db.insert(igMinigamePlays).values({
    companyId, playerId: player.id, minigameId: game.id, seed,
    prizeKey: prize.key, result: { prize }, idempotencyKey: idem,
  }).returning();
  let bonusId: string | null = null;
  const points = num(prize.points);
  if (points > 0) {
    await grantPoints(companyId, actor, player.id, points, `minigameplay:${play.id}`, "minigame", play.id);
  }
  if (prize.bonus_template_code || prize.bonus_template_id) {
    const b = await grantBonus(companyId, actor, {
      playerId: player.id,
      templateId: (prize.bonus_template_id as string) ?? null,
      templateCode: (prize.bonus_template_code as string) ?? null,
      grantId: `minigame:${play.id}`,
      amount: prize.bonus_amount != null ? num(prize.bonus_amount) : undefined,
      campaignRef: `minigame:${game.gameKey}`,
    });
    bonusId = b.bonus.id;
  }
  const [row] = await db.update(igMinigamePlays)
    .set({ pointsAwarded: moneyStr(points), bonusId: bonusId ?? undefined })
    .where(eq(igMinigamePlays.id, play.id)).returning();
  await audit(companyId, actor, "minigame.played", "minigame_play", row.id, {
    game_key: game.gameKey, prize_key: prize.key, points, seed,
  });
  return { play: row, prize, duplicate: false };
}

/* ---------------------------------------------------- dispatch agendados */
export async function enrollScheduledJourneys(companyId: string, actor: string): Promise<number> {
  const journeys = await db.select().from(igJourneys)
    .where(and(eq(igJourneys.companyId, companyId), eq(igJourneys.status, "published")));
  let enrolled = 0;
  for (const j of journeys) {
    const schedule = (j.schedule ?? {}) as Ctx;
    const trigger = (journeyDef(j).trigger ?? {}) as Ctx;
    const isScheduled = trigger.type === "schedule" || schedule.interval_hours != null;
    if (!isScheduled) continue;
    const nextRun = schedule.next_run_at ? new Date(String(schedule.next_run_at)) : null;
    if (nextRun && nextRun > new Date()) continue;
    const intervalHours = num(schedule.interval_hours ?? 24) || 24;
    let memberIds: string[] = [];
    if (schedule.segment_id) {
      const evaluated = await evaluateAndStoreSegment(companyId, String(schedule.segment_id));
      memberIds = evaluated.memberPlayerIds ?? [];
    } else {
      memberIds = (await db.select({ id: igPlayers.id }).from(igPlayers).where(eq(igPlayers.companyId, companyId))).map((r) => r.id);
    }
    for (const pid of memberIds) {
      const r = await enrollJourney(companyId, actor, j.id, pid, { defer: true });
      if (!r.duplicate) {
        enrolled++;
        await processJourneyRun(companyId, actor, r.run.id).catch(() => undefined);
      }
    }
    const next = new Date(Date.now() + intervalHours * 3600000);
    await db.update(igJourneys).set({
      schedule: { ...schedule, next_run_at: next.toISOString() }, updatedAt: new Date(),
    }).where(eq(igJourneys.id, j.id));
    await audit(companyId, actor, "journey.scheduled_enroll", "journey", j.id, { members: memberIds.length });
  }
  return enrolled;
}

export type { IgPlayerRow };
