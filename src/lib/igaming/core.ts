import { and, asc, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db/client";
import {
  igAuditLog, igBonusTemplates, igBonuses, igEvents, igJackpotContributions, igJackpots,
  igJackpotWins, igLedgerEntries, igMessages, igPlayers, igTemplates, leads,
  type IgBonusRow, type IgPlayerRow,
} from "@/db/schema";
import { notFound, unprocessable } from "@/lib/errors";
import { sendCampaignMessage, type ChannelSendResult } from "@/lib/campaign-providers";
import {
  bonusAmountForDeposit, deterministicRoll, dynamicBonusAmount, hourInTimezone,
  inQuietHours, renderTemplate, wageringProgress, type Ctx, type PlayerFeatures,
} from "./domain";

/* Executor Drizzle (db ou transação) — permite compor operações atômicas. */
export type Exec = typeof db;

export const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
export const round4 = (n: number) => Math.round(n * 10000) / 10000;
export const moneyStr = (n: number) => String(round4(n));

export async function audit(
  companyId: string, actor: string, action: string, entity = "", entityId = "",
  detail: Ctx = {}, exec: Exec = db,
): Promise<void> {
  await exec.insert(igAuditLog).values({ companyId, actor, action, entity, entityId, detail });
}

/* ---------------------------------------------------------------- jogadores */
export interface PlayerUpsertInput {
  externalPlayerId?: string | null;
  leadId?: string | null;
  country?: string; currency?: string; language?: string; timezone?: string;
  kycStatus?: string; vipTier?: string;
  tags?: string[]; attributes?: Ctx; consents?: Ctx;
}

export async function getPlayer(companyId: string, playerId: string): Promise<IgPlayerRow> {
  const [p] = await db.select().from(igPlayers)
    .where(and(eq(igPlayers.id, playerId), eq(igPlayers.companyId, companyId))).limit(1);
  if (!p) throw notFound("Jogador");
  return p;
}

export async function findPlayerByExternal(companyId: string, externalId: string): Promise<IgPlayerRow | null> {
  const [p] = await db.select().from(igPlayers)
    .where(and(eq(igPlayers.companyId, companyId), eq(igPlayers.externalPlayerId, externalId))).limit(1);
  return p ?? null;
}

export async function upsertPlayer(
  companyId: string, actor: string, input: PlayerUpsertInput,
): Promise<{ player: IgPlayerRow; created: boolean }> {
  let existing: IgPlayerRow | undefined;
  if (input.leadId) {
    const [p] = await db.select().from(igPlayers)
      .where(and(eq(igPlayers.companyId, companyId), eq(igPlayers.leadId, input.leadId))).limit(1);
    existing = p;
  }
  if (!existing && input.externalPlayerId) {
    existing = (await findPlayerByExternal(companyId, input.externalPlayerId)) ?? undefined;
  }
  const patch: Partial<IgPlayerRow> = { updatedAt: new Date() };
  if (input.leadId !== undefined) patch.leadId = input.leadId ?? undefined;
  if (input.externalPlayerId) patch.externalPlayerId = input.externalPlayerId;
  if (input.country !== undefined) patch.country = input.country;
  if (input.currency !== undefined) patch.currency = input.currency;
  if (input.language !== undefined) patch.language = input.language;
  if (input.timezone !== undefined) patch.timezone = input.timezone;
  if (input.kycStatus !== undefined) patch.kycStatus = input.kycStatus;
  if (input.vipTier !== undefined) patch.vipTier = input.vipTier;
  if (input.tags !== undefined) patch.tags = input.tags;
  if (input.attributes !== undefined) patch.attributes = { ...((existing?.attributes as Ctx) ?? {}), ...input.attributes };
  if (input.consents !== undefined) patch.consents = { ...((existing?.consents as Ctx) ?? {}), ...input.consents };

  if (existing) {
    const [row] = await db.update(igPlayers).set(patch).where(eq(igPlayers.id, existing.id)).returning();
    return { player: row, created: false };
  }
  if (!input.externalPlayerId) throw unprocessable("external_player_id (ou lead_id já cadastrado) é obrigatório.");
  const [row] = await db.insert(igPlayers).values({
    companyId, leadId: input.leadId ?? undefined, externalPlayerId: input.externalPlayerId,
    country: input.country ?? "", currency: input.currency ?? "BRL",
    language: input.language ?? "pt-BR", timezone: input.timezone ?? "America/Sao_Paulo",
    kycStatus: input.kycStatus ?? "unknown", vipTier: input.vipTier ?? "bronze",
    tags: input.tags ?? [], attributes: input.attributes ?? {}, consents: input.consents ?? {},
  }).returning();
  await audit(companyId, actor, "player.created", "player", row.id, { external_player_id: row.externalPlayerId });
  return { player: row, created: true };
}

export async function listPlayers(companyId: string, limit = 200) {
  return db.select().from(igPlayers).where(eq(igPlayers.companyId, companyId))
    .orderBy(desc(igPlayers.points)).limit(limit);
}

/* ---------------------------------------------------- contexto do jogador */
export interface PlayerContextResult {
  ctx: Ctx;
  features: PlayerFeatures;
  lead: typeof leads.$inferSelect | null;
  events: Array<typeof igEvents.$inferSelect>;
}

const DAY = 86400000;
function daysSince(ts: Date | null | undefined, now: Date): number {
  if (!ts) return 999;
  return Math.max(0, (now.getTime() - ts.getTime()) / DAY);
}

export async function buildPlayerContext(
  companyId: string, player: IgPlayerRow, now = new Date(),
): Promise<PlayerContextResult> {
  const lead = player.leadId
    ? (await db.select().from(leads).where(eq(leads.id, player.leadId)).limit(1))[0] ?? null
    : null;
  const events = await db.select().from(igEvents)
    .where(and(eq(igEvents.companyId, companyId), eq(igEvents.playerId, player.id)))
    .orderBy(desc(igEvents.occurredAt)).limit(500);
  const inWin = (type: string, days: number) =>
    events.filter((e) => e.type === type && now.getTime() - e.occurredAt.getTime() <= days * DAY);
  const sumAmt = (list: typeof events, fields = ["amount", "stake"]) =>
    list.reduce((a, e) => a + num((e.payload as Ctx)?.[fields[0]] ?? (e.payload as Ctx)?.[fields[1]]), 0);
  const bets7 = inWin("bet.placed", 7);
  const bets30 = inWin("bet.placed", 30);
  const settled30 = inWin("bet.settled", 30);
  const deps30 = inWin("deposit.completed", 30);
  const betEvents = events.filter((e) => e.type === "bet.placed" || e.type === "bet.settled");
  const amounts = betEvents.map((e) => num((e.payload as Ctx).amount ?? (e.payload as Ctx).stake));
  const avg = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
  const std = amounts.length > 1
    ? Math.sqrt(amounts.reduce((a, x) => a + (x - avg) ** 2, 0) / amounts.length) : 0;
  const lastDate = (types: string[]) => events.find((e) => types.includes(e.type))?.occurredAt ?? null;
  const ggr30 = settled30.reduce(
    (a, e) => a + num((e.payload as Ctx).stake ?? (e.payload as Ctx).amount) - num((e.payload as Ctx).payout), 0,
  );
  const features: PlayerFeatures = {
    days_since_last_bet: daysSince(lastDate(["bet.placed", "bet.settled"]), now),
    days_since_last_deposit: daysSince(lastDate(["deposit.completed"]), now),
    days_since_last_session: daysSince(lastDate(["session.started", "session.ended"]), now),
    bets_7d: bets7.length, bets_30d: bets30.length,
    deposits_30d: deps30.length, deposit_sum_30d: sumAmt(deps30),
    ggr_30d: round4(ggr30),
    sessions_7d: inWin("session.started", 7).length,
    tenure_days: Math.max(0, (now.getTime() - player.createdAt.getTime()) / DAY),
    avg_bet_amount: round4(avg), std_bet_amount: round4(std),
    last_bet_amount: amounts[0] ?? 0,
    bets_last_hour: events.filter((e) => now.getTime() - e.occurredAt.getTime() <= 3600000 && e.type.startsWith("bet.")).length,
    bet_count_total: betEvents.length,
    deposit_count_total: events.filter((e) => e.type === "deposit.completed").length,
  };
  const leadMeta = (lead?.metadata ?? {}) as Ctx;
  const ctx: Ctx = {
    player_id: player.id, external_player_id: player.externalPlayerId,
    lead_id: player.leadId, country: player.country, currency: player.currency,
    language: player.language, timezone: player.timezone, kyc_status: player.kycStatus,
    vip_tier: player.vipTier, level: player.level, xp: num(player.xp), points: num(player.points),
    tags: player.tags, churn_risk: player.churnRisk, ltv: player.ltvPrediction ? num(player.ltvPrediction) : null,
    anomaly_score: player.anomalyScore, next_best_action: player.nextBestAction,
    ...features,
    name: lead?.name ?? player.externalPlayerId, email: lead?.email ?? "", phone: lead?.phone ?? "",
    status: lead?.status ?? "", source: lead?.source ?? "", score: lead?.score ?? 0,
    player: {
      name: lead?.name ?? player.externalPlayerId,
      first_name: (lead?.name ?? "").split(" ")[0] ?? "",
      email: lead?.email ?? "", level: player.level, points: num(player.points),
      vip_tier: player.vipTier, external_player_id: player.externalPlayerId,
    },
    attributes: player.attributes, consents: player.consents,
    ...(player.attributes as Ctx),
    ...Object.fromEntries(Object.entries(leadMeta).filter(([k]) => !k.startsWith("optout"))),
  };
  return { ctx, features, lead, events };
}

/* ------------------------------------------------------------------- ledger */
export interface LedgerResult { entry: typeof igLedgerEntries.$inferSelect; balanceAfter: number; duplicate: boolean }

async function accountBalanceTx(tx: Exec, companyId: string, player: IgPlayerRow, account: string): Promise<number> {
  if (account === "points") return num(player.points);
  const rows = await tx.select({ amount: igLedgerEntries.amount }).from(igLedgerEntries)
    .where(and(eq(igLedgerEntries.companyId, companyId), eq(igLedgerEntries.playerId, player.id), eq(igLedgerEntries.account, account)));
  return round4(rows.reduce((a, r) => a + num(r.amount), 0));
}

export async function accountBalance(companyId: string, playerId: string, account: string): Promise<number> {
  const player = await getPlayer(companyId, playerId);
  return accountBalanceTx(db, companyId, player, account);
}

/**
 * Lança (ou lê, se idempotente) um registro no ledger imutável.
 * Linha do jogador travada (FOR UPDATE): saldo nunca fica negativo salvo
 * allowNegative (estorno de bônus já gasto → registrado e auditado).
 */
export async function applyLedger(
  companyId: string, actor: string, playerId: string,
  opts: {
    account: string; amount: number; idempotencyKey: string;
    referenceType?: string; referenceId?: string; meta?: Ctx; allowNegative?: boolean;
  },
  exec: Exec = db,
): Promise<LedgerResult> {
  const run = async (tx: Exec): Promise<LedgerResult> => {
    const [existing] = await tx.select().from(igLedgerEntries)
      .where(and(eq(igLedgerEntries.companyId, companyId), eq(igLedgerEntries.idempotencyKey, opts.idempotencyKey))).limit(1);
    if (existing) return { entry: existing, balanceAfter: num(existing.balanceAfter), duplicate: true };
    const [player] = await tx.select().from(igPlayers)
      .where(and(eq(igPlayers.id, playerId), eq(igPlayers.companyId, companyId))).for("update").limit(1);
    if (!player) throw notFound("Jogador");
    const before = await accountBalanceTx(tx, companyId, player, opts.account);
    const after = round4(before + opts.amount);
    if (!opts.allowNegative && after < 0) {
      throw unprocessable(`Saldo insuficiente em ${opts.account}: ${before} + (${opts.amount}) < 0.`);
    }
    const [entry] = await tx.insert(igLedgerEntries).values({
      companyId, playerId, account: opts.account, amount: moneyStr(opts.amount),
      balanceAfter: moneyStr(after), referenceType: opts.referenceType ?? "",
      referenceId: opts.referenceId ?? "", idempotencyKey: opts.idempotencyKey,
      meta: opts.meta ?? {},
    }).returning();
    if (opts.account === "points") {
      await tx.update(igPlayers).set({ points: moneyStr(after), updatedAt: new Date() }).where(eq(igPlayers.id, player.id));
    }
    return { entry, balanceAfter: after, duplicate: false };
  };
  const result = exec === db
    ? await db.transaction((tx) => run(tx as unknown as Exec))
    : await run(exec);
  if (!result.duplicate && exec === db) {
    await audit(companyId, actor, "ledger.apply", "ledger_entry", result.entry.id, {
      player_id: playerId, account: opts.account, amount: opts.amount,
      idempotency_key: opts.idempotencyKey,
    });
  }
  return result;
}

export const grantPoints = (
  companyId: string, actor: string, playerId: string, amount: number, idempotencyKey: string,
  refType = "", refId = "", exec: Exec = db,
) => applyLedger(companyId, actor, playerId, {
  account: "points", amount, idempotencyKey, referenceType: refType, referenceId: refId,
}, exec);

/* ------------------------------------------------------------------- bônus */
export async function resolveTemplate(companyId: string, id: string | null | undefined, code: string | null | undefined) {
  if (id) {
    const [t] = await db.select().from(igBonusTemplates)
      .where(and(eq(igBonusTemplates.id, id), eq(igBonusTemplates.companyId, companyId))).limit(1);
    if (t) return t;
  }
  if (code) {
    const [t] = await db.select().from(igBonusTemplates)
      .where(and(eq(igBonusTemplates.companyId, companyId), eq(igBonusTemplates.code, code))).limit(1);
    if (t) return t;
  }
  return null;
}

export interface GrantBonusInput {
  playerId: string;
  templateId?: string | null; templateCode?: string | null;
  grantId: string; amount?: number;
  amountStrategy?: "fixed" | "from_deposit" | "dynamic";
  depositAmount?: number;
  campaignRef?: string; meta?: Ctx;
}

async function grantBonusTx(
  tx: Exec, companyId: string, actor: string, input: GrantBonusInput,
): Promise<{ bonus: IgBonusRow; duplicate: boolean }> {
  const [existing] = await tx.select().from(igBonuses)
    .where(and(eq(igBonuses.companyId, companyId), eq(igBonuses.grantId, input.grantId))).limit(1);
  if (existing) return { bonus: existing, duplicate: true };
  const player = (await tx.select().from(igPlayers)
    .where(and(eq(igPlayers.id, input.playerId), eq(igPlayers.companyId, companyId))).limit(1))[0];
  if (!player) throw notFound("Jogador");
  const template = await resolveTemplate(companyId, input.templateId, input.templateCode);
  const config = (template?.config ?? {}) as Ctx;
  let amount = input.amount ?? 0;
  if (input.amountStrategy === "from_deposit" || (amount <= 0 && input.depositAmount != null)) {
    amount = bonusAmountForDeposit(config, input.depositAmount ?? 0);
  } else if (input.amountStrategy === "dynamic" && amount > 0) {
    amount = dynamicBonusAmount(amount, {
      cap: config.cap != null ? num(config.cap) : undefined,
      ltv: player.ltvPrediction ? num(player.ltvPrediction) : null,
      churnRisk: player.churnRisk,
      deposits30d: (player.attributes as Ctx).deposits_30d != null ? num((player.attributes as Ctx).deposits_30d) : undefined,
    });
  }
  if (amount <= 0 && template) {
    amount = num(config.fixed_amount);
  }
  if (!(amount > 0)) throw unprocessable("Valor do bônus inválido (informe amount > 0 ou template com fixed_amount).");

  let templateRow: typeof igBonusTemplates.$inferSelect | null = null;
  if (template) {
    const [locked] = await tx.select().from(igBonusTemplates)
      .where(and(eq(igBonusTemplates.id, template.id), eq(igBonusTemplates.companyId, companyId))).for("update").limit(1);
    templateRow = locked ?? null;
    if (!templateRow?.isActive) throw unprocessable("Template de bônus inativo.");
    if (templateRow.budgetTotal != null) {
      const spent = num(templateRow.budgetSpent);
      if (spent + amount > num(templateRow.budgetTotal)) {
        throw unprocessable(`Orçamento do template excedido: gasto ${spent} + ${amount} > teto ${num(templateRow.budgetTotal)}.`);
      }
    }
    if (templateRow.dailyCap != null) {
      const since = new Date(); since.setHours(0, 0, 0, 0);
      const todays = await tx.select({ amount: igBonuses.amount }).from(igBonuses)
        .where(and(eq(igBonuses.templateId, templateRow.id), gte(igBonuses.createdAt, since)));
      const totalToday = todays.reduce((a, r) => a + num(r.amount), 0);
      if (totalToday + amount > num(templateRow.dailyCap)) {
        throw unprocessable("Cap diário do template excedido.");
      }
    }
  }
  const multiplier = config.wagering_multiplier != null
    ? num(config.wagering_multiplier)
    : template?.bonusType === "cashback" ? 1 : 5;
  const expiryDays = config.expiry_days != null ? num(config.expiry_days) : 7;
  const [bonus] = await tx.insert(igBonuses).values({
    companyId, playerId: input.playerId, templateId: template?.id ?? undefined,
    grantId: input.grantId, bonusType: template?.bonusType ?? "cashback",
    status: "issued", amount: moneyStr(amount), currency: player.currency,
    wageringRequired: moneyStr(amount * multiplier), wageringDone: "0",
    campaignRef: input.campaignRef ?? "",
    meta: { ...(input.meta ?? {}), amount_strategy: input.amountStrategy ?? "fixed" },
    expiresAt: expiryDays > 0 ? new Date(Date.now() + expiryDays * 86400000) : undefined,
  }).returning();
  if (templateRow) {
    await tx.update(igBonusTemplates)
      .set({ budgetSpent: moneyStr(num(templateRow.budgetSpent) + amount), updatedAt: new Date() })
      .where(eq(igBonusTemplates.id, templateRow.id));
  }
  await applyLedger(companyId, actor, input.playerId, {
    account: "bonus", amount, idempotencyKey: `bonusgrant:${input.grantId}`,
    referenceType: "bonus", referenceId: bonus.id,
  }, tx);
  return { bonus, duplicate: false };
}

export async function grantBonus(companyId: string, actor: string, input: GrantBonusInput, exec: Exec = db) {
  const result = exec === db
    ? await db.transaction((tx) => grantBonusTx(tx as unknown as Exec, companyId, actor, input))
    : await grantBonusTx(exec, companyId, actor, input);
  if (!result.duplicate) {
    await audit(companyId, actor, "bonus.granted", "bonus", result.bonus.id, {
      grant_id: input.grantId, amount: num(result.bonus.amount), player_id: input.playerId,
    });
  }
  return result;
}

export async function setBonusStatus(
  companyId: string, actor: string, bonusId: string,
  to: "activated" | "wagering" | "cancelled",
): Promise<IgBonusRow> {
  const bonus = (await db.select().from(igBonuses)
    .where(and(eq(igBonuses.id, bonusId), eq(igBonuses.companyId, companyId))).limit(1))[0];
  if (!bonus) throw notFound("Bônus");
  if (bonus.status === "completed" || bonus.status === "expired" || bonus.status === "cancelled") {
    throw unprocessable(`Bônus em estado final (${bonus.status}) não pode mudar.`);
  }
  if (to === "cancelled") {
    await applyLedger(companyId, actor, bonus.playerId, {
      account: "bonus", amount: -num(bonus.amount), idempotencyKey: `bonusreverse:${bonus.id}`,
      referenceType: "bonus", referenceId: bonus.id, allowNegative: true,
    });
  }
  if (to === "wagering" && num(bonus.wageringRequired) <= 0) {
    // Sem wagering: alterna direto para completed (crédito em carteira)
    await completeBonusInternal(companyId, actor, bonus);
    const [row] = await db.select().from(igBonuses).where(eq(igBonuses.id, bonusId)).limit(1);
    return row!;
  }
  const [row] = await db.update(igBonuses)
    .set({ status: to, updatedAt: new Date() }).where(eq(igBonuses.id, bonusId)).returning();
  await audit(companyId, actor, `bonus.${to}`, "bonus", bonusId, { from: bonus.status });
  return row;
}

async function completeBonusInternal(companyId: string, actor: string, bonus: IgBonusRow): Promise<void> {
  await db.update(igBonuses).set({ status: "completed", updatedAt: new Date() }).where(eq(igBonuses.id, bonus.id));
  await applyLedger(companyId, actor, bonus.playerId, {
    account: "bonus", amount: -num(bonus.amount), idempotencyKey: `wageringmove:${bonus.id}`,
    referenceType: "bonus", referenceId: bonus.id, allowNegative: true,
  });
  await applyLedger(companyId, actor, bonus.playerId, {
    account: "wallet", amount: num(bonus.amount), idempotencyKey: `wageringcomplete:${bonus.id}`,
    referenceType: "bonus", referenceId: bonus.id,
  });
  await audit(companyId, actor, "bonus.completed", "bonus", bonus.id, { amount: num(bonus.amount) });
}

/** Wagering em tempo real a partir de bet.settled (contribuição por jogo). */
export async function applyBetToBonuses(
  companyId: string, actor: string, playerId: string, payload: Ctx,
): Promise<Array<Record<string, unknown>>> {
  const stake = num(payload.stake ?? payload.amount);
  if (!(stake > 0)) return [];
  const open = await db.select().from(igBonuses)
    .where(and(eq(igBonuses.companyId, companyId), eq(igBonuses.playerId, playerId)))
    .orderBy(asc(igBonuses.createdAt));
  const templates = new Map<string, Ctx>();
  const effects: Array<Record<string, unknown>> = [];
  for (const bonus of open) {
    if (bonus.status !== "activated" && bonus.status !== "wagering") continue;
    if (!templates.has(bonus.templateId ?? "")) {
      const t = bonus.templateId
        ? (await db.select().from(igBonusTemplates)
            .where(eq(igBonusTemplates.id, bonus.templateId)).limit(1))[0]
        : undefined;
      templates.set(bonus.templateId ?? "", (t?.config ?? {}) as Ctx);
    }
    const config = templates.get(bonus.templateId ?? "") ?? {};
    const gain = Math.round(wageringProgress(stake, String(payload.game_id ?? ""), config) * 10000) / 10000;
    const done = round4(num(bonus.wageringDone) + gain);
    const required = num(bonus.wageringRequired);
    const patch: Partial<IgBonusRow> = { wageringDone: moneyStr(done), updatedAt: new Date() };
    if (bonus.status === "activated") patch.status = "wagering";
    await db.update(igBonuses).set(patch).where(eq(igBonuses.id, bonus.id));
    effects.push({ bonus_id: bonus.id, kind: "wagering", gain, wagering_done: done, wagering_required: required, status: patch.status ?? bonus.status });
    await audit(companyId, actor, "bonus.wagering", "bonus", bonus.id, {
      gain, done, required, game_id: payload.game_id ?? null,
    });
    if (required > 0 && done >= required) {
      const [fresh] = await db.select().from(igBonuses).where(eq(igBonuses.id, bonus.id)).limit(1);
      await completeBonusInternal(companyId, actor, fresh!);
      effects.push({ bonus_id: bonus.id, kind: "wagering_completed", amount: num(bonus.amount) });
    }
  }
  return effects;
}

export async function expireBonus(companyId: string, actor: string, bonus: IgBonusRow): Promise<boolean> {
  if (!["issued", "activated", "wagering"].includes(bonus.status)) return false;
  if (!bonus.expiresAt || bonus.expiresAt > new Date()) return false;
  await applyLedger(companyId, actor, bonus.playerId, {
    account: "bonus", amount: -num(bonus.amount), idempotencyKey: `bonusexpire:${bonus.id}`,
    referenceType: "bonus", referenceId: bonus.id, allowNegative: true,
  });
  await db.update(igBonuses).set({ status: "expired", updatedAt: new Date() }).where(eq(igBonuses.id, bonus.id));
  await audit(companyId, actor, "bonus.expired", "bonus", bonus.id, { amount: num(bonus.amount) });
  return true;
}

/* ---------------------------------------------------------------- jackpots */
export async function contributeJackpot(
  companyId: string, actor: string, jackpotId: string,
  input: { betId: string; playerId?: string | null; stakeAmount: number; source?: string },
): Promise<{ contribution: typeof igJackpotContributions.$inferSelect; duplicate: boolean; balance: number }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Exec;
    const [jackpot] = await t.select().from(igJackpots)
      .where(and(eq(igJackpots.id, jackpotId), eq(igJackpots.companyId, companyId))).for("update").limit(1);
    if (!jackpot) throw notFound("Jackpot");
    if (jackpot.status !== "active") throw unprocessable("Jackpot inativo.");
    const [existing] = await t.select().from(igJackpotContributions)
      .where(and(eq(igJackpotContributions.companyId, companyId), eq(igJackpotContributions.jackpotId, jackpotId), eq(igJackpotContributions.betId, input.betId))).limit(1);
    if (existing) return { contribution: existing, duplicate: true, balance: num(jackpot.balance) };
    const source = input.source ?? "player";
    const pct = source === "operator" ? jackpot.operatorContributionPct
      : source === "seed" ? 100 : jackpot.playerContributionPct;
    const amount = round4((input.stakeAmount * pct) / 100);
    const [row] = await t.insert(igJackpotContributions).values({
      companyId, jackpotId, playerId: input.playerId ?? undefined, betId: input.betId,
      amount: moneyStr(amount), source,
    }).returning();
    const newBalance = jackpot.jackpotType === "fixed"
      ? num(jackpot.fixedAmount ?? jackpot.balance)
      : round4(num(jackpot.balance) + amount);
    await t.update(igJackpots)
      .set({ balance: moneyStr(newBalance), updatedAt: new Date() }).where(eq(igJackpots.id, jackpotId));
    await audit(companyId, actor, "jackpot.contribution", "jackpot", jackpotId, {
      bet_id: input.betId, amount, source, balance: newBalance,
    }, t);
    return { contribution: row, duplicate: false, balance: newBalance };
  });
}

export async function payJackpot(
  companyId: string, actor: string, jackpotId: string, playerId: string, betId: string,
): Promise<{ win: typeof igJackpotWins.$inferSelect; duplicate: boolean }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Exec;
    const [jackpot] = await t.select().from(igJackpots)
      .where(and(eq(igJackpots.id, jackpotId), eq(igJackpots.companyId, companyId))).for("update").limit(1);
    if (!jackpot) throw notFound("Jackpot");
    const [existing] = await t.select().from(igJackpotWins)
      .where(and(eq(igJackpotWins.companyId, companyId), eq(igJackpotWins.jackpotId, jackpotId), eq(igJackpotWins.betId, betId))).limit(1);
    if (existing) return { win: existing, duplicate: true };
    const amount = round4(jackpot.jackpotType === "fixed"
      ? num(jackpot.fixedAmount ?? jackpot.balance) : num(jackpot.balance));
    if (!(amount > 0) || amount < num(jackpot.minWinAmount)) {
      throw unprocessable(`Saldo do jackpot (${amount}) abaixo do mínimo para pagamento (${num(jackpot.minWinAmount)}).`);
    }
    const [win] = await t.insert(igJackpotWins).values({
      companyId, jackpotId, playerId, amount: moneyStr(amount), betId, tier: jackpot.tier,
    }).returning();
    await t.update(igJackpots)
      .set({ balance: moneyStr(num(jackpot.seedAmount)), updatedAt: new Date() })
      .where(eq(igJackpots.id, jackpotId));
    await applyLedger(companyId, actor, playerId, {
      account: "wallet", amount, idempotencyKey: `jackpotwin:${win.id}`,
      referenceType: "jackpot_win", referenceId: win.id, meta: { jackpot_id: jackpotId, bet_id: betId },
    }, t);
    await audit(companyId, actor, "jackpot.won", "jackpot", jackpotId, {
      win_id: win.id, player_id: playerId, amount, bet_id: betId,
    }, t);
    return { win, duplicate: false };
  });
}

/** Contribuição automática + gatilho determinístico em bet.settled. */
export async function processJackpotsForBet(
  companyId: string, actor: string, player: IgPlayerRow, payload: Ctx, eventId: string,
): Promise<Array<Record<string, unknown>>> {
  const effects: Array<Record<string, unknown>> = [];
  const stake = num(payload.stake ?? payload.amount);
  const betId = String(payload.bet_id ?? eventId);
  const jackpots = await db.select().from(igJackpots)
    .where(and(eq(igJackpots.companyId, companyId), eq(igJackpots.status, "active")));
  for (const jp of jackpots) {
    if (jp.currency !== player.currency) continue;
    const limits = (jp.jurisdictionLimits ?? {}) as Ctx;
    const games = limits.game_ids as string[] | undefined;
    if (Array.isArray(games) && games.length && payload.game_id && !games.includes(String(payload.game_id))) continue;
    if (stake > 0) {
      const c = await contributeJackpot(companyId, actor, jp.id, {
        betId, playerId: player.id, stakeAmount: stake, source: "player",
      });
      effects.push({ kind: "jackpot_contribution", jackpot_id: jp.id, amount: num(c.contribution.amount), duplicate: c.duplicate });
    }
    const triggered = payload.jackpot_win === true
      || (jp.triggerProbability > 0 && deterministicRoll(`${jp.id}:${betId}`) < jp.triggerProbability);
    if (triggered) {
      const fresh = (await db.select().from(igJackpots).where(eq(igJackpots.id, jp.id)).limit(1))[0];
      if (fresh && num(fresh.balance) >= num(fresh.minWinAmount) && num(fresh.balance) > 0) {
        const w = await payJackpot(companyId, actor, jp.id, player.id, betId);
        effects.push({ kind: "jackpot_win", jackpot_id: jp.id, win_id: w.win.id, amount: num(w.win.amount), duplicate: w.duplicate });
      }
    }
  }
  return effects;
}

/* ---------------------------------------------------- templates e mensagens */
export async function getTemplate(companyId: string, channel: string, key: string) {
  const [t] = await db.select().from(igTemplates)
    .where(and(eq(igTemplates.companyId, companyId), eq(igTemplates.channel, channel), eq(igTemplates.templateKey, key), eq(igTemplates.isActive, true))).limit(1);
  return t ?? null;
}

export function hasConsent(player: IgPlayerRow, leadMeta: Ctx, channel: string, category: string): boolean {
  if (leadMeta.optout === true || leadMeta.suppressed === true || leadMeta[`optout_${channel}`] === true) return false;
  const consents = (player.consents ?? {}) as Ctx;
  if (consents[channel] === false || consents.all === false) return false;
  if (category === "transactional") return true;
  // Marketing: bloqueio rígido sem opt-in explícito registrado (spec 1.4)
  return consents[channel] === true || consents.all === true;
}

export function isQuietNow(player: IgPlayerRow, now = new Date()): boolean {
  const qh = (player.attributes as Ctx).quiet_hours as Ctx | undefined;
  const start = qh && typeof qh.start === "number" ? qh.start : 22;
  const end = qh && typeof qh.end === "number" ? qh.end : 8;
  return inQuietHours(hourInTimezone(now, player.timezone || "UTC").hour, start, end);
}

export async function renderForPlayer(
  companyId: string, player: IgPlayerRow, lead: typeof leads.$inferSelect | null,
  opts: { channel: string; templateKey?: string; subject?: string; body?: string },
): Promise<{ subject: string; body: string; templateKey: string }> {
  let subject = opts.subject ?? "";
  let body = opts.body ?? "";
  let templateKey = opts.templateKey ?? "";
  if (opts.templateKey) {
    const t = await getTemplate(companyId, opts.channel, opts.templateKey);
    if (t) {
      subject = subject || t.subject;
      body = t.body || body;
      templateKey = t.templateKey;
    }
  }
  const attrs = (player.attributes ?? {}) as Ctx;
  const vars: Ctx = {
    ...attrs,
    player: {
      name: lead?.name ?? player.externalPlayerId,
      first_name: (lead?.name ?? "").split(" ")[0] ?? "",
      email: lead?.email ?? "", level: player.level,
      points: num(player.points), vip_tier: player.vipTier,
      external_player_id: player.externalPlayerId,
    },
    name: lead?.name ?? "",
    first_name: (lead?.name ?? "").split(" ")[0] ?? "",
    email: lead?.email ?? "",
    level: player.level,
    points: num(player.points),
  };
  return { subject: renderTemplate(subject, vars), body: renderTemplate(body, vars), templateKey };
}

export interface SendMessageInput {
  channels: string[];
  templateKey?: string; subject?: string; body?: string;
  category?: "marketing" | "transactional";
  journeyRunId?: string | null;
  meta?: Ctx;
  bypassQuietHours?: boolean;
}

/**
 * Envio multicanal com cascata: tenta cada canal na ordem; opt-out/quiet/
 * frequência/sem-recipiente/falha de provedor avançam para o próximo.
 * Canais reais (email/sms/whatsapp/telegram) reusam campaign-providers;
 * push/popup/viber/ivr são registrados como simulados sem provedor.
 */
export async function sendPlayerMessage(
  companyId: string, actor: string, player: IgPlayerRow, input: SendMessageInput,
): Promise<{ delivered: boolean; channel: string | null; attempts: Array<Record<string, unknown>> }> {
  const lead = player.leadId
    ? (await db.select().from(leads).where(eq(leads.id, player.leadId)).limit(1))[0] ?? null
    : null;
  const leadMeta = (lead?.metadata ?? {}) as Ctx;
  const attrs = (player.attributes ?? {}) as Ctx;
  const category = input.category ?? "marketing";
  const quiet = !input.bypassQuietHours && category === "marketing" && isQuietNow(player);
  const attempts: Array<Record<string, unknown>> = [];
  let fallbackFrom: string | null = null;

  const record = async (
    channel: string, status: string, provider: string | null,
    providerMessageId: string | null, error: string | null, body: string, subject: string, templateKey: string,
  ) => {
    const [row] = await db.insert(igMessages).values({
      companyId, playerId: player.id, leadId: player.leadId ?? undefined, channel,
      templateKey, subject: subject || null, body, status, provider,
      providerMessageId, journeyRunId: input.journeyRunId ?? undefined,
      fallbackFrom: fallbackFrom ?? undefined, attempts: 1, error,
      meta: { ...(input.meta ?? {}), category },
      sentAt: ["sent", "delivered", "simulated"].includes(status) ? new Date() : undefined,
    }).returning();
    return row;
  };

  for (const channel of input.channels) {
    const rendered = await renderForPlayer(companyId, player, lead, {
      channel, templateKey: input.templateKey, subject: input.subject, body: input.body,
    });
    if (!hasConsent(player, leadMeta, channel, category)) {
      const row = await record(channel, "skipped_optout", null, null, "sem opt-in registrado para o canal", rendered.body, rendered.subject, rendered.templateKey);
      attempts.push({ message_id: row.id, channel, status: row.status });
      await audit(companyId, actor, "message.blocked_optout", "ig_message", row.id, { player_id: player.id, channel });
      fallbackFrom = channel;
      continue;
    }
    if (quiet) {
      const row = await record(channel, "skipped_quiet", null, null, "quiet hours do jogador", rendered.body, rendered.subject, rendered.templateKey);
      attempts.push({ message_id: row.id, channel, status: row.status });
      fallbackFrom = channel;
      continue;
    }
    const cap = attrs.frequency_cap_per_day != null ? num(attrs.frequency_cap_per_day) : Infinity;
    if (Number.isFinite(cap)) {
      const since = new Date(); since.setHours(0, 0, 0, 0);
      const todays = await db.select({ id: igMessages.id }).from(igMessages)
        .where(and(eq(igMessages.playerId, player.id), eq(igMessages.channel, channel), gte(igMessages.createdAt, since)));
      const sentToday = todays.length;
      if (sentToday >= cap) {
        const row = await record(channel, "skipped_frequency", null, null, `cap diário ${cap} atingido`, rendered.body, rendered.subject, rendered.templateKey);
        attempts.push({ message_id: row.id, channel, status: row.status });
        fallbackFrom = channel;
        continue;
      }
    }
    const recipient =
      channel === "email" ? (lead?.email ?? "")
      : channel === "sms" || channel === "whatsapp" || channel === "viber" || channel === "ivr" ? (lead?.phone ?? String(attrs.phone ?? ""))
      : channel === "telegram" ? String(leadMeta.telegram_chat_id ?? attrs.telegram_chat_id ?? "")
      : channel === "push" ? String(attrs.push_token ?? "device")
      : "onsite"; // popup
    if (!recipient) {
      const row = await record(channel, "skipped_no_recipient", null, null, "sem contato para o canal", rendered.body, rendered.subject, rendered.templateKey);
      attempts.push({ message_id: row.id, channel, status: row.status });
      fallbackFrom = channel;
      continue;
    }
    let result: ChannelSendResult;
    if (["email", "sms", "whatsapp", "telegram"].includes(channel)) {
      result = await sendCampaignMessage({
        channel: channel as "email" | "sms" | "whatsapp" | "telegram",
        recipient, subject: rendered.subject || null, body: rendered.body,
      });
    } else {
      result = { ok: true, simulated: true, provider: `simulado:${channel}`, providerMessageId: null, error: null };
    }
    const status = !result.ok ? "failed" : result.simulated ? "simulated" : "sent";
    const row = await record(channel, status, result.provider, result.providerMessageId, result.error, rendered.body, rendered.subject, rendered.templateKey);
    attempts.push({ message_id: row.id, channel, status, provider: result.provider });
    if (result.ok) return { delivered: true, channel, attempts };
    fallbackFrom = channel;
  }
  return { delivered: false, channel: null, attempts };
}

/* ------------------------------------------------------------- event store */
export async function recordEventOnly(
  companyId: string, input: {
    eventId: string; type: string; playerId?: string | null; leadId?: string | null;
    payload?: Ctx; occurredAt?: Date | null; macro?: boolean;
  },
) {
  const exec = db;
  const [row] = await exec.insert(igEvents).values({
    companyId, eventId: input.eventId, type: input.type,
    playerId: input.playerId ?? undefined, leadId: input.leadId ?? undefined,
    payload: input.payload ?? {}, occurredAt: input.occurredAt ?? new Date(),
  }).returning();
  return row;
}
