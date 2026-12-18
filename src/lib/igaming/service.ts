import { and, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db/client";
import {
  igBonuses, igEvents, igJackpots, igJourneys, igJourneyRuns, igLedgerEntries,
  igMessageEvents, igMessages, igMissions, igPlayers, igPlayerMissions, igPlayerScores,
  igSegments, igTournaments,
  type IgPlayerRow,
} from "@/db/schema";
import { notFound } from "@/lib/errors";
import { defaultXpForEvent, maskEmail, maskPhone, type Ctx } from "./domain";
import {
  applyBetToBonuses, attributeDepositToMessages, audit, buildPlayerContext, expireBonus,
  findPlayerByExternal, getPlayer, num, processJackpotsForBet, recordEventOnly, upsertPlayer,
} from "./core";
import {
  applyXp, awardMedals, enrollScheduledJourneys, evaluateSegmentMembers, expireSegmentImports,
  handleWaitingResumes, processAutomationRules, processJourneyRun, progressMissions,
  progressTournaments, triggerJourneysOnEvent,
} from "./engagement";
import { scorePlayer } from "./ai";

/* -------------------------------------------------------------- serialização */
export function playerToApi(p: IgPlayerRow) {
  return {
    id: p.id, company_id: p.companyId, lead_id: p.leadId,
    external_player_id: p.externalPlayerId, country: p.country, currency: p.currency,
    language: p.language, timezone: p.timezone, kyc_status: p.kycStatus,
    vip_tier: p.vipTier, level: p.level, xp: num(p.xp), points: num(p.points),
    tags: p.tags, attributes: p.attributes, consents: p.consents,
    churn_risk: p.churnRisk, ltv_prediction: p.ltvPrediction ? num(p.ltvPrediction) : null,
    anomaly_score: p.anomalyScore, next_best_action: p.nextBestAction,
    // spec v2
    self_excluded: p.selfExcluded, rfm_score: p.rfmScore || null, rfm_cluster: p.rfmCluster || null,
    anonymized_at: p.anonymizedAt,
    last_seen_at: p.lastSeenAt, first_deposit_at: p.firstDepositAt,
    created_at: p.createdAt, updated_at: p.updatedAt,
  };
}

/* --------------------------------------------------------- ingestão (M1/M3) */
export interface IngestInput {
  eventId: string;
  type: string;
  playerId?: string | null;
  externalPlayerId?: string | null;
  leadId?: string | null;
  payload?: Ctx;
  occurredAt?: string | null;
}

const AI_RESCORE_EVENTS = new Set(["session.ended", "deposit.completed"]);

/**
 * Porta de entrada do event bus: grava o evento (idempotente por
 * company_id+event_id) e despacha sincrono para regras, missões, torneios,
 * jornadas (esperas por evento + gatilhos), wagering, jackpots, XP/níveis,
 * medalhas e re-score de IA. Falha de um passo não derruba os demais —
 * vira efeito registrado em `effects[]` e no audit log.
 */
export async function ingestEvent(companyId: string, actor: string, input: IngestInput) {
  const payload = input.payload ?? {};
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();

  const [existing] = await db.select().from(igEvents)
    .where(and(eq(igEvents.companyId, companyId), eq(igEvents.eventId, input.eventId))).limit(1);
  if (existing) {
    return { event: existing, duplicate: true, effects: [] as Array<Record<string, unknown>> };
  }

  let player: IgPlayerRow | null = null;
  if (input.playerId) {
    player = (await db.select().from(igPlayers)
      .where(and(eq(igPlayers.id, input.playerId), eq(igPlayers.companyId, companyId))).limit(1))[0] ?? null;
  }
  if (!player && input.externalPlayerId) {
    player = await findPlayerByExternal(companyId, input.externalPlayerId);
    if (!player) {
      player = (await upsertPlayer(companyId, actor, {
        externalPlayerId: input.externalPlayerId, leadId: input.leadId ?? undefined,
      })).player;
    }
  }
  if (!player && input.leadId) {
    const { player: created } = await upsertPlayer(companyId, actor, { leadId: input.leadId }).catch(async () => {
      // lead sem external id: usa o próprio uuid do lead como chave externa
      return upsertPlayer(companyId, actor, { leadId: input.leadId, externalPlayerId: input.leadId! });
    });
    player = created;
  }

  const event = await recordEventOnly(companyId, {
    eventId: input.eventId, type: input.type,
    playerId: player?.id ?? null, leadId: input.leadId ?? player?.leadId ?? null,
    payload, occurredAt,
  });

  const effects: Array<Record<string, unknown>> = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const r = await fn();
      if (Array.isArray(r)) effects.push(...(r as Array<Record<string, unknown>>).map((e) => ({ step: name, ...e })));
      else if (r && typeof r === "object") effects.push({ step: name, ...(r as Ctx) });
      return r;
    } catch (err) {
      console.error(`[igaming] ingest step ${name} falhou:`, err);
      effects.push({ step: name, ok: false, error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  };

  if (player) {
    const patch: Partial<IgPlayerRow> = { lastSeenAt: occurredAt, updatedAt: new Date() };
    if (input.type === "deposit.completed" && !player.firstDepositAt) {
      patch.firstDepositAt = occurredAt;
    }
    await db.update(igPlayers).set(patch).where(eq(igPlayers.id, player.id));
    player = { ...player, ...patch };

    await step("journey_resume", () => handleWaitingResumes(companyId, actor, player!.id, input.type, payload));
    await step("rules", () => processAutomationRules(companyId, actor, event, player!));
    await step("tournaments", () => progressTournaments(companyId, actor, event, player!.id));
    await step("missions", () => progressMissions(companyId, actor, event, player!.id));
    if (input.type === "bet.settled") {
      await step("wagering", () => applyBetToBonuses(companyId, actor, player!.id, payload));
    }
    if (input.type === "deposit.completed") {
      // atribuição de conversão (spec 2.6): depósito em até 24h após um
      // envio atribui a receita à mensagem mais engajada do jogador
      await step("attribution", () => attributeDepositToMessages(companyId, actor, player!, payload));
    }
    if (input.type === "bet.placed" || input.type === "bet.settled") {
      await step("jackpots", () => processJackpotsForBet(companyId, actor, player!, payload, input.eventId));
    }
    const xpGain = defaultXpForEvent(input.type, payload);
    if (xpGain > 0) {
      const xp = await step("xp", () => applyXp(companyId, actor, player!.id, xpGain));
      if (xp && typeof xp === "object" && (xp as Ctx).leveledUp) {
        await step("journey_triggers_level", () => triggerJourneysOnEvent(companyId, actor, player!.id, "level.up"));
      }
    }
    await step("medals", () => awardMedals(companyId, actor, player!.id, "event", {
      event_type: input.type, event: payload,
    }));
    await step("journey_triggers", () => triggerJourneysOnEvent(companyId, actor, player!.id, input.type));
    if (AI_RESCORE_EVENTS.has(input.type)) {
      await step("ai_score", async () => {
        const fresh = await getPlayer(companyId, player!.id);
        const scores = await scorePlayer(companyId, actor, fresh);
        return scores.map((s) => ({ model_key: s.model_key, score: s.score }));
      });
    }
  }

  await audit(companyId, actor, "event.ingested", "ig_event", event.id, {
    event_id: input.eventId, type: input.type, player_id: player?.id ?? null, effects: effects.length,
  });
  return { event, duplicate: false, effects };
}

export async function ingestBatch(companyId: string, actor: string, events: IngestInput[]) {
  const results = [];
  for (const e of events) results.push(await ingestEvent(companyId, actor, e));
  return {
    total: results.length,
    duplicates: results.filter((r) => r.duplicate).length,
    processed: results.filter((r) => !r.duplicate).length,
    results,
  };
}

/* ---------------------------------------------------------------- dispatch */
export async function dispatchDue(companyId: string, actor: string, limit = 100) {
  const now = new Date();
  const dueRuns = await db.select().from(igJourneyRuns)
    .where(and(eq(igJourneyRuns.companyId, companyId), eq(igJourneyRuns.state, "waiting")))
    .orderBy(igJourneyRuns.nextRunAt).limit(limit);
  let processedRuns = 0;
  for (const run of dueRuns) {
    if (run.nextRunAt && run.nextRunAt > now) continue;
    // espera SEM timeout (nextRunAt null): só um evento retoma a run —
    // o cron não deve tocá-la (evita flicker waiting→active a cada ciclo).
    if (run.waitingForEvent && !run.nextRunAt) continue;
    // wait_for_event com timeout vencido (spec 2.3): marca __timeout para o
    // nó de espera retomar pelo ramo next_timeout; delays seguem direto.
    const isEventTimeout = Boolean(run.waitingForEvent);
    await db.update(igJourneyRuns).set({
      state: "active",
      ...(isEventTimeout ? { context: { ...(run.context as Ctx), __timeout: true } } : {}),
      updatedAt: new Date(),
    }).where(eq(igJourneyRuns.id, run.id));
    await processJourneyRun(companyId, actor, run.id).catch((err) => {
      console.error("[igaming] dispatch journey falhou:", err);
    });
    processedRuns++;
  }
  const bonuses = await db.select().from(igBonuses)
    .where(and(eq(igBonuses.companyId, companyId), lte(igBonuses.expiresAt, now)));
  let expiredBonuses = 0;
  for (const b of bonuses) {
    if (await expireBonus(companyId, actor, b)) expiredBonuses++;
  }
  const pms = await db.select().from(igPlayerMissions)
    .where(and(eq(igPlayerMissions.companyId, companyId), lte(igPlayerMissions.expiresAt, now)));
  let expiredMissions = 0;
  for (const pm of pms) {
    if (pm.status === "in_progress" || pm.status === "completed") {
      await db.update(igPlayerMissions).set({ status: "expired", updatedAt: new Date() }).where(eq(igPlayerMissions.id, pm.id));
      expiredMissions++;
    }
  }
  const scheduled = await enrollScheduledJourneys(companyId, actor);
  const expiredImports = await expireSegmentImports(companyId, actor);
  return {
    processed_runs: processedRuns, expired_bonuses: expiredBonuses,
    expired_missions: expiredMissions, scheduled_enrollments: scheduled,
    expired_segment_imports: expiredImports,
  };
}

/* ---------------------------------------------------------------- analytics */
const DAY = 86400000;

export async function analyticsOverview(companyId: string) {
  const now = new Date();
  const since = (d: number) => new Date(now.getTime() - d * DAY);
  const [players, events24, events7d, events30d, bonuses, messages, missionsAll, pms, tournaments, jackpots, scores] =
    await Promise.all([
      db.select().from(igPlayers).where(eq(igPlayers.companyId, companyId)),
      db.select().from(igEvents).where(and(eq(igEvents.companyId, companyId), gte(igEvents.occurredAt, since(1)))).limit(20000),
      db.select().from(igEvents).where(and(eq(igEvents.companyId, companyId), gte(igEvents.occurredAt, since(7)))).limit(50000),
      db.select().from(igEvents).where(and(eq(igEvents.companyId, companyId), gte(igEvents.occurredAt, since(30)))).limit(100000),
      db.select().from(igBonuses).where(eq(igBonuses.companyId, companyId)),
      db.select().from(igMessages).where(eq(igMessages.companyId, companyId)).limit(20000),
      db.select().from(igMissions).where(eq(igMissions.companyId, companyId)),
      db.select().from(igPlayerMissions).where(eq(igPlayerMissions.companyId, companyId)),
      db.select().from(igTournaments).where(eq(igTournaments.companyId, companyId)),
      db.select().from(igJackpots).where(eq(igJackpots.companyId, companyId)),
      db.select().from(igPlayerScores).where(eq(igPlayerScores.companyId, companyId)).orderBy(desc(igPlayerScores.createdAt)).limit(5000),
    ]);

  const distinctPlayers = (list: typeof events30d) => new Set(list.map((e) => e.playerId).filter(Boolean)).size;
  const ggr30 = events30d.filter((e) => e.type === "bet.settled").reduce(
    (a, e) => a + num((e.payload as Ctx).stake ?? (e.payload as Ctx).amount) - num((e.payload as Ctx).payout), 0);
  const deposits30 = events30d.filter((e) => e.type === "deposit.completed").reduce(
    (a, e) => a + num((e.payload as Ctx).amount), 0);
  const byStatus: Record<string, number> = {};
  const byChannel: Record<string, number> = {};
  for (const m of messages) {
    byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
    byChannel[m.channel] = (byChannel[m.channel] ?? 0) + 1;
  }
  const churnScores = scores.filter((s) => s.modelKey === "churn");
  const latestChurn = new Map<string, number>();
  for (const s of churnScores) if (!latestChurn.has(s.playerId)) latestChurn.set(s.playerId, s.score);
  const avgChurn = latestChurn.size
    ? Math.round(([...latestChurn.values()].reduce((a, b) => a + b, 0) / latestChurn.size) * 10000) / 10000
    : null;
  const ledger = await db.select({ amount: igLedgerEntries.amount, account: igLedgerEntries.account })
    .from(igLedgerEntries).where(eq(igLedgerEntries.companyId, companyId)).limit(50000);

  return {
    generated_at: now.toISOString(),
    players: players.length,
    points_liability: Math.round(players.reduce((a, p) => a + num(p.points), 0) * 100) / 100,
    dau: distinctPlayers(events24),
    mau_30d: distinctPlayers(events30d),
    events_24h: events24.length,
    events_7d: events7d.length,
    ggr_30d: Math.round(ggr30 * 100) / 100,
    deposits_30d: Math.round(deposits30 * 100) / 100,
    messages: { total: messages.length, by_status: byStatus, by_channel: byChannel },
    bonuses: {
      granted: bonuses.length,
      granted_total: Math.round(bonuses.reduce((a, b) => a + num(b.amount), 0) * 100) / 100,
      completed: bonuses.filter((b) => b.status === "completed").length,
      wagering: bonuses.filter((b) => b.status === "wagering" || b.status === "activated").length,
      expired: bonuses.filter((b) => b.status === "expired").length,
    },
    missions: {
      definitions: missionsAll.length,
      in_progress: pms.filter((p) => p.status === "in_progress").length,
      completed_pending_claim: pms.filter((p) => p.status === "completed").length,
      claimed: pms.filter((p) => p.status === "claimed").length,
    },
    tournaments: {
      total: tournaments.length,
      active: tournaments.filter((t) => t.status === "active").length,
    },
    jackpots: {
      total: jackpots.length,
      balance_total: Math.round(jackpots.reduce((a, j) => a + num(j.balance), 0) * 100) / 100,
    },
    ai: { avg_churn_risk: avgChurn, scored_players: latestChurn.size },
    ledger_entries: ledger.length,
    top_players_by_points: [...players].sort((a, b) => num(b.points) - num(a.points)).slice(0, 10)
      .map((p) => ({ player_id: p.id, external_player_id: p.externalPlayerId, points: num(p.points), level: p.level })),
  };
}

export async function campaignAnalytics(companyId: string) {
  const messages = await db.select().from(igMessages)
    .where(eq(igMessages.companyId, companyId)).orderBy(desc(igMessages.createdAt)).limit(20000);
  const funnel = { queued: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, failed: 0, skipped: 0 };
  for (const m of messages) {
    if (m.status === "queued") funnel.queued++;
    else if (m.status === "sent" || m.status === "simulated") funnel.sent++;
    else if (m.status === "delivered") funnel.delivered++;
    else if (m.status === "opened") funnel.opened++;
    else if (m.status === "clicked") funnel.clicked++;
    else if (m.status === "failed") funnel.failed++;
    else funnel.skipped++;
  }
  // receita atribuída (spec 2.6): depósitos em até 24h após envios (30d)
  const since30 = new Date(Date.now() - 30 * DAY);
  const conversions = await db.select({ amount: igMessageEvents.amount })
    .from(igMessageEvents)
    .where(and(
      eq(igMessageEvents.companyId, companyId), eq(igMessageEvents.action, "converted"),
      gte(igMessageEvents.createdAt, since30),
    ));
  const attributedRevenue = Math.round(conversions.reduce((a, c) => a + num(c.amount), 0) * 100) / 100;
  const journeys = await db.select().from(igJourneys).where(eq(igJourneys.companyId, companyId));
  const runs = await db.select().from(igJourneyRuns).where(eq(igJourneyRuns.companyId, companyId)).limit(20000);
  const byJourney = journeys.map((j) => {
    const jr = runs.filter((r) => r.journeyId === j.id);
    return {
      journey_id: j.id, name: j.name, status: j.status,
      runs: jr.length,
      completed: jr.filter((r) => r.state === "completed").length,
      active: jr.filter((r) => r.state === "active" || r.state === "waiting").length,
      variants: jr.reduce<Record<string, number>>((a, r) => {
        if (r.variant) a[r.variant] = (a[r.variant] ?? 0) + 1;
        return a;
      }, {}),
    };
  });
  return { funnel, attributed_revenue_30d: attributedRevenue, conversions_30d: conversions.length, journeys: byJourney };
}

export async function segmentExportCsv(companyId: string, segmentId: string, maskPii: boolean) {
  const seg = (await db.select().from(igSegments)
    .where(and(eq(igSegments.id, segmentId), eq(igSegments.companyId, companyId))).limit(1))[0];
  if (!seg) throw notFound("Segmento");
  const { memberIds } = seg.isDynamic
    ? await evaluateSegmentMembers(companyId, seg.definition)
    : { memberIds: seg.memberPlayerIds ?? [] };
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = ["player_id,external_player_id,level,points,vip_tier,country,churn_risk,email_masked,phone_masked"];
  for (const pid of memberIds.slice(0, 100000)) {
    const p = (await db.select().from(igPlayers).where(eq(igPlayers.id, pid)).limit(1))[0];
    if (!p) continue;
    const { lead } = await buildPlayerContext(companyId, p);
    lines.push([
      p.id, p.externalPlayerId, p.level, num(p.points), p.vipTier, p.country,
      p.churnRisk ?? "", maskPii ? maskEmail(lead?.email) : (lead?.email ?? ""),
      maskPii ? maskPhone(lead?.phone) : (lead?.phone ?? ""),
    ].map(esc).join(","));
  }
  return { csv: lines.join("\n"), rows: lines.length - 1, segment: seg.name };
}
