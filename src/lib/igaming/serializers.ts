import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  igAutomationRules, igBonuses, igJackpots, igJourneys, igSegments, igTournaments,
  type IgBonusRow, type IgJackpotRow, type IgJourneyRow,
} from "@/db/schema";
import { notFound } from "@/lib/errors";
import { num } from "./core";

/** Serializers + getters de rota (arquivos route.ts do Next só exportam handlers). */

export function journeyToApi(j: IgJourneyRow) {
  return {
    id: j.id, company_id: j.companyId, name: j.name, status: j.status, version: j.version,
    definition: j.definition, schedule: j.schedule, created_by: j.createdBy,
    created_at: j.createdAt, updated_at: j.updatedAt,
  };
}

export async function getJourneyRow(companyId: string, id: string): Promise<IgJourneyRow> {
  const [j] = await db.select().from(igJourneys)
    .where(and(eq(igJourneys.id, id), eq(igJourneys.companyId, companyId))).limit(1);
  if (!j) throw notFound("Jornada");
  return j;
}

export function ruleToApi(r: typeof igAutomationRules.$inferSelect) {
  return {
    id: r.id, company_id: r.companyId, name: r.name, event_type: r.eventType,
    conditions: r.conditions, actions: r.actions, else_actions: r.elseActions,
    accumulator: r.accumulator, rate_limit: r.rateLimit, priority: r.priority,
    is_active: r.isActive, version: r.version, created_at: r.createdAt, updated_at: r.updatedAt,
  };
}

export function segmentToApi(s: typeof igSegments.$inferSelect) {
  return {
    id: s.id, company_id: s.companyId, name: s.name, definition: s.definition,
    is_dynamic: s.isDynamic, member_count: s.memberCount,
    member_player_ids: s.isDynamic ? undefined : s.memberPlayerIds,
    evaluated_at: s.evaluatedAt, created_at: s.createdAt, updated_at: s.updatedAt,
  };
}

export async function getSegmentRow(companyId: string, id: string) {
  const [s] = await db.select().from(igSegments)
    .where(and(eq(igSegments.id, id), eq(igSegments.companyId, companyId))).limit(1);
  if (!s) throw notFound("Segmento");
  return s;
}

export function tournamentToApi(t: typeof igTournaments.$inferSelect) {
  return {
    id: t.id, company_id: t.companyId, name: t.name, metric: t.metric, status: t.status,
    entry_mode: t.entryMode, segment_id: t.segmentId, prizes: t.prizes,
    starts_at: t.startsAt, ends_at: t.endsAt, created_at: t.createdAt,
  };
}

export async function getTournamentRow(companyId: string, id: string) {
  const [t] = await db.select().from(igTournaments)
    .where(and(eq(igTournaments.id, id), eq(igTournaments.companyId, companyId))).limit(1);
  if (!t) throw notFound("Torneio");
  return t;
}

export function bonusToApi(b: IgBonusRow) {
  return {
    id: b.id, company_id: b.companyId, player_id: b.playerId, template_id: b.templateId,
    grant_id: b.grantId, bonus_type: b.bonusType, status: b.status,
    amount: num(b.amount), currency: b.currency,
    wagering_required: num(b.wageringRequired), wagering_done: num(b.wageringDone),
    wagering_remaining: Math.max(0, Math.round((num(b.wageringRequired) - num(b.wageringDone)) * 100) / 100),
    campaign_ref: b.campaignRef, meta: b.meta, expires_at: b.expiresAt,
    created_at: b.createdAt, updated_at: b.updatedAt,
  };
}

export async function getBonusRow(companyId: string, id: string): Promise<IgBonusRow> {
  const [b] = await db.select().from(igBonuses)
    .where(and(eq(igBonuses.id, id), eq(igBonuses.companyId, companyId))).limit(1);
  if (!b) throw notFound("Bônus");
  return b;
}

export function jackpotToApi(j: IgJackpotRow) {
  const displayBalance = j.displayObfuscation
    ? Number((num(j.balance) * 0.97).toFixed(2))
    : num(j.balance);
  return {
    id: j.id, company_id: j.companyId, name: j.name, jackpot_type: j.jackpotType,
    tier: j.tier, currency: j.currency,
    balance: displayBalance, balance_exact: j.displayObfuscation ? undefined : num(j.balance),
    seed_amount: num(j.seedAmount), fixed_amount: j.fixedAmount ? num(j.fixedAmount) : null,
    player_contribution_pct: j.playerContributionPct,
    operator_contribution_pct: j.operatorContributionPct,
    trigger_probability: j.triggerProbability, min_win_amount: num(j.minWinAmount),
    status: j.status, display_obfuscation: j.displayObfuscation,
    jurisdiction_limits: j.jurisdictionLimits, created_at: j.createdAt, updated_at: j.updatedAt,
  };
}

export async function getJackpotRow(companyId: string, id: string): Promise<IgJackpotRow> {
  const [j] = await db.select().from(igJackpots)
    .where(and(eq(igJackpots.id, id), eq(igJackpots.companyId, companyId))).limit(1);
  if (!j) throw notFound("Jackpot");
  return j;
}
