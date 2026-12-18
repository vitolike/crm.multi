import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  emailSendEvents,
  emailSenderAccounts,
  providerConnections,
  type EmailSenderAccountRow,
} from "@/db/schema";
import { decryptSecret, encryptSecret, isEncrypted } from "@/lib/integrations/crypto";
import { fieldByKey, getProvider } from "@/lib/integrations/registry";
import {
  isEmailPoolProviderId,
  senderCapacity,
  type EmailPoolProviderId,
  type EmailQuotaPeriod,
  type EmailSenderAccountView,
  type SenderPoolAccountState,
} from "./sender-pool-domain";

/**
 * Pool de envio de e-mail (server-only): várias contas do mesmo serviço
 * por empresa, enviando simultaneamente com cota + limite por hora.
 *
 * - Contas vivem em `email_sender_accounts` (migration 0016), separadas do
 *   catálogo de integrações (uma conexão por provedor). Sem contas no pool,
 *   as campanhas seguem no comportamento legado (catálogo > .env > simulado).
 * - O uso é contado em `email_send_events`: reserva antes de enviar
 *   (sob advisory lock por conta, para lotes concorrentes não estourarem
 *   o teto), fecha como sent/failed depois. Só 'sent' + reservas recentes
 *   consomem cota — tentativa que falhou não gasta a quantidade da conta.
 * - Janela da hora: móvel, últimos 60 minutos. Cota por dia/mês: calendário
 *   America/Sao_Paulo. Cota total: desde sempre.
 */

export type { EmailSenderAccountView };

export interface PoolSender extends SenderPoolAccountState {
  channel: "email";
  config: Record<string, string>;
}

function isMissingPoolTable(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.message} ${(err as { cause?: unknown }).cause ?? ""}` : String(err);
  return /email_sender_accounts|email_send_events/.test(msg) && /(does not exist|42P01|undefined)/i.test(msg);
}

interface UsageCounts {
  usedLastHour: number;
  usedToday: number;
  usedThisMonth: number;
  usedTotal: number;
}

const emptyUsage = (): UsageCounts => ({ usedLastHour: 0, usedToday: 0, usedThisMonth: 0, usedTotal: 0 });

/**
 * Uso por conta: 'sent' + 'reserved' dos últimos 10 minutos (reserva órfã
 * de processo que morreu expira da contagem). Dia/mês no fuso de São Paulo.
 */
async function usageByAccount(
  companyId: string,
  executor: Pick<typeof db, "select"> = db,
): Promise<Map<string, UsageCounts>> {
  const rows = await executor
    .select({
      senderAccountId: emailSendEvents.senderAccountId,
      usedLastHour: sql<number>`count(*) filter (where ${emailSendEvents.createdAt} >= now() - interval '1 hour')::int`,
      usedToday: sql<number>`count(*) filter (where ${emailSendEvents.createdAt} >= (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'))::int`,
      usedThisMonth: sql<number>`count(*) filter (where ${emailSendEvents.createdAt} >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'))::int`,
      usedTotal: sql<number>`count(*)::int`,
    })
    .from(emailSendEvents)
    .where(
      and(
        eq(emailSendEvents.companyId, companyId),
        sql`(${emailSendEvents.status} = 'sent' or (${emailSendEvents.status} = 'reserved' and ${emailSendEvents.createdAt} >= now() - interval '10 minutes'))`,
      ),
    )
    .groupBy(emailSendEvents.senderAccountId);
  return new Map(
    rows.map((r) => [
      r.senderAccountId,
      {
        usedLastHour: Number(r.usedLastHour) || 0,
        usedToday: Number(r.usedToday) || 0,
        usedThisMonth: Number(r.usedThisMonth) || 0,
        usedTotal: Number(r.usedTotal) || 0,
      },
    ]),
  );
}

function usedInPeriod(usage: UsageCounts, period: EmailQuotaPeriod): number {
  return period === "day" ? usage.usedToday : period === "month" ? usage.usedThisMonth : usage.usedTotal;
}

function toState(row: EmailSenderAccountRow, usage: UsageCounts): SenderPoolAccountState {
  return {
    id: row.id,
    providerId: row.providerId,
    label: row.label,
    status: row.status,
    sendingEnabled: row.sendingEnabled,
    sendQuota: row.sendQuota,
    sendQuotaPeriod: row.sendQuotaPeriod,
    hourlyLimit: row.hourlyLimit,
    priority: row.priority,
    usedLastHour: usage.usedLastHour,
    usedInQuotaPeriod: usedInPeriod(usage, row.sendQuotaPeriod),
  };
}

function decryptConfig(row: EmailSenderAccountRow): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row.config ?? {})) {
    out[k] = isEncrypted(v) ? decryptSecret(v) : v;
  }
  return out;
}

async function listRows(companyId: string): Promise<EmailSenderAccountRow[]> {
  return db
    .select()
    .from(emailSenderAccounts)
    .where(eq(emailSenderAccounts.companyId, companyId))
    .orderBy(asc(emailSenderAccounts.priority), asc(emailSenderAccounts.createdAt));
}

/** Contas do pool para a tela de Integrações (sem segredos, com uso atual). */
export async function listEmailSenderAccounts(
  companyId: string,
): Promise<{ accounts: EmailSenderAccountView[]; tableMissing: boolean }> {
  try {
    const [rows, usage] = await Promise.all([listRows(companyId), usageByAccount(companyId)]);
    return {
      tableMissing: false,
      accounts: rows.map((row) => {
        const provider = getProvider(row.providerId);
        const publicConfig: Record<string, string> = {};
        for (const [k, v] of Object.entries(row.config ?? {})) {
          if (provider && !fieldByKey(provider, k)?.secret && !isEncrypted(v)) publicConfig[k] = v;
        }
        const state = toState(row, usage.get(row.id) ?? emptyUsage());
        return {
          id: row.id,
          providerId: row.providerId,
          providerName: provider?.name ?? row.providerId,
          label: row.label,
          status: row.status,
          sendingEnabled: row.sendingEnabled,
          sendQuota: row.sendQuota,
          sendQuotaPeriod: row.sendQuotaPeriod,
          hourlyLimit: row.hourlyLimit,
          priority: row.priority,
          lastError: row.lastError,
          lastValidatedAt: row.lastValidatedAt?.toISOString() ?? null,
          publicConfig,
          usedLastHour: state.usedLastHour,
          usedInQuotaPeriod: state.usedInQuotaPeriod,
          blockedReason: senderCapacity(state).blockedReason,
        };
      }),
    };
  } catch (err) {
    if (isMissingPoolTable(err)) {
      console.error("[email-pool] tabelas ausentes — rode npm run db:migrate (0016)");
      return { accounts: [], tableMissing: true };
    }
    throw err;
  }
}

/**
 * Estado do pool para o envio das campanhas. `hasAccounts` decide se o pool
 * manda no canal e-mail: com contas cadastradas (mesmo todas desativadas ou
 * no limite) a entrega espera — nunca cai no legado ilimitado nem no
 * simulado por acidente. Sem contas (ou sem migration), legado continua.
 */
export async function resolveEmailPool(
  companyId: string,
): Promise<{ hasAccounts: boolean; senders: PoolSender[] }> {
  try {
    const [rows, usage] = await Promise.all([listRows(companyId), usageByAccount(companyId)]);
    const senders: PoolSender[] = rows.map((row) => ({
      ...toState(row, usage.get(row.id) ?? emptyUsage()),
      channel: "email" as const,
      // Só descriptografa quem pode enviar; o resto nem entra na escolha.
      config: row.status === "connected" && row.sendingEnabled ? decryptConfig(row) : {},
    }));
    return { hasAccounts: rows.length > 0, senders };
  } catch (err) {
    if (isMissingPoolTable(err)) {
      console.error("[email-pool] tabelas ausentes — usando envio legado até rodar db:migrate (0016)");
      return { hasAccounts: false, senders: [] };
    }
    throw err;
  }
}

/**
 * Reserva 1 envio na conta, respeitando cota + limite/hora de forma atômica
 * (advisory lock por conta + recontagem dentro da transação). Retorna o id
 * do evento, ou null se a conta bateu algum teto (outro lote chegou antes).
 */
export async function reserveEmailSend(input: {
  companyId: string;
  accountId: string;
  providerId: string;
  campaignDeliveryId?: string | null;
  kind?: "campaign" | "test";
}): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`email-pool:${input.companyId}:${input.accountId}`})::bigint)`,
    );
    const [row] = await tx
      .select()
      .from(emailSenderAccounts)
      .where(
        and(
          eq(emailSenderAccounts.id, input.accountId),
          eq(emailSenderAccounts.companyId, input.companyId),
        ),
      )
      .limit(1);
    if (!row) return null;
    const usage = await usageByAccount(input.companyId, tx);
    const state = toState(row, usage.get(row.id) ?? emptyUsage());
    if (!senderCapacity(state).eligible) return null;

    const [event] = await tx
      .insert(emailSendEvents)
      .values({
        companyId: input.companyId,
        senderAccountId: input.accountId,
        providerId: input.providerId,
        campaignDeliveryId: input.campaignDeliveryId ?? null,
        kind: input.kind ?? "campaign",
        status: "reserved",
      })
      .returning({ id: emailSendEvents.id });
    return event.id;
  });
}

/** Fecha a reserva: 'sent' consome cota; 'failed' libera a quantidade. */
export async function completeEmailSend(
  eventId: string,
  ok: boolean,
  error?: string | null,
): Promise<void> {
  await db
    .update(emailSendEvents)
    .set({
      status: ok ? "sent" : "failed",
      error: ok ? null : (error ?? null)?.slice(0, 500) ?? null,
      completedAt: new Date(),
    })
    .where(eq(emailSendEvents.id, eventId));
}

/* ------------------------------------------------------------------ CRUD */

export async function getEmailSenderAccount(companyId: string, accountId: string) {
  const [row] = await db
    .select()
    .from(emailSenderAccounts)
    .where(
      and(eq(emailSenderAccounts.id, accountId), eq(emailSenderAccounts.companyId, companyId)),
    )
    .limit(1);
  return row ?? null;
}

/** Config descriptografada (server-only) — para mesclar segredo em branco. */
export function decryptedPoolConfig(row: EmailSenderAccountRow): Record<string, string> {
  return decryptConfig(row);
}

export async function saveEmailSenderAccount(input: {
  id?: string | null;
  companyId: string;
  providerId: EmailPoolProviderId;
  label: string;
  status: "connected" | "error" | "configuring";
  config: Record<string, string>;
  sendingEnabled: boolean;
  sendQuota: number | null;
  sendQuotaPeriod: EmailQuotaPeriod;
  hourlyLimit: number | null;
  priority?: number;
  lastError?: string | null;
  validated?: boolean;
  createdBy?: string | null;
}): Promise<string> {
  const provider = getProvider(input.providerId);
  const stored: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.config)) {
    if (v === undefined || v === null || v === "") continue;
    stored[k] = provider && fieldByKey(provider, k)?.secret ? encryptSecret(v) : v;
  }
  const now = new Date();
  const values = {
    companyId: input.companyId,
    providerId: input.providerId,
    label: input.label,
    status: input.status,
    config: stored,
    sendingEnabled: input.sendingEnabled,
    sendQuota: input.sendQuota,
    sendQuotaPeriod: input.sendQuotaPeriod,
    hourlyLimit: input.hourlyLimit,
    priority: input.priority ?? 100,
    lastError: input.lastError ?? null,
    ...(input.validated ? { lastValidatedAt: now } : {}),
    updatedAt: now,
  };

  if (input.id) {
    const [row] = await db
      .update(emailSenderAccounts)
      .set(values)
      .where(
        and(
          eq(emailSenderAccounts.id, input.id),
          eq(emailSenderAccounts.companyId, input.companyId),
        ),
      )
      .returning({ id: emailSenderAccounts.id });
    if (!row) throw new Error("Conta de envio não encontrada nesta empresa.");
    return row.id;
  }
  const [row] = await db
    .insert(emailSenderAccounts)
    .values({ ...values, createdBy: input.createdBy ?? null })
    .returning({ id: emailSenderAccounts.id });
  return row.id;
}

export async function setEmailSenderEnabled(
  companyId: string,
  accountId: string,
  enabled: boolean,
): Promise<void> {
  await db
    .update(emailSenderAccounts)
    .set({ sendingEnabled: enabled, updatedAt: new Date() })
    .where(
      and(eq(emailSenderAccounts.id, accountId), eq(emailSenderAccounts.companyId, companyId)),
    );
}

export async function deleteEmailSenderAccount(companyId: string, accountId: string): Promise<void> {
  await db
    .delete(emailSenderAccounts)
    .where(
      and(eq(emailSenderAccounts.id, accountId), eq(emailSenderAccounts.companyId, companyId)),
    );
}

/**
 * Copia as conexões de e-mail já conectadas no catálogo (Resend/SES/SMTP)
 * para o pool, sem limites definidos — ponto de partida para quem já usa o
 * sistema. Rótulo repetido é pulado (importar de novo não duplica).
 */
export async function importLegacyEmailConnections(
  companyId: string,
  createdBy?: string | null,
): Promise<number> {
  const [connections, existing] = await Promise.all([
    db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.companyId, companyId)),
    listRows(companyId),
  ]);
  const labels = new Set(existing.map((r) => r.label.trim().toLowerCase()));
  let imported = 0;
  for (const conn of connections) {
    if (conn.status !== "connected" || !isEmailPoolProviderId(conn.providerId)) continue;
    const label = getProvider(conn.providerId)?.name ?? conn.providerId;
    if (labels.has(label.toLowerCase())) continue;
    await db.insert(emailSenderAccounts).values({
      companyId,
      providerId: conn.providerId,
      label,
      status: "connected",
      config: conn.config ?? {},
      sendingEnabled: true,
      sendQuota: null,
      sendQuotaPeriod: "day",
      hourlyLimit: null,
      lastValidatedAt: conn.lastValidatedAt,
      createdBy: createdBy ?? null,
    });
    labels.add(label.toLowerCase());
    imported++;
  }
  return imported;
}
