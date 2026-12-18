/**
 * Domínio puro do pool de envio de e-mail (sem banco, sem rede — testável).
 *
 * Várias contas (inclusive do mesmo serviço: vários SMTPs) enviam ao mesmo
 * tempo. Cada conta declara quanto aceita:
 *  - `sendQuota` + `sendQuotaPeriod`: quantidade no dia / mês / total
 *    (null = ilimitado);
 *  - `hourlyLimit`: teto na janela móvel de 60 minutos (null = ilimitado).
 *
 * A escolha distribui proporcionalmente à capacidade: uma conta de
 * 500/hora recebe ~5x os envios de uma de 100/hora, e nenhuma passa do
 * seu teto — quem bate o limite sai da rotação até a janela liberar.
 */

export const EMAIL_QUOTA_PERIODS = ["day", "month", "total"] as const;
export type EmailQuotaPeriod = (typeof EMAIL_QUOTA_PERIODS)[number];

export const EMAIL_QUOTA_PERIOD_LABELS: Record<EmailQuotaPeriod, string> = {
  day: "por dia",
  month: "por mês",
  total: "no total",
};

/** Provedores de e-mail que podem entrar no pool (registry, canal email). */
export const EMAIL_POOL_PROVIDER_IDS = ["resend", "amazon-ses", "smtp"] as const;
export type EmailPoolProviderId = (typeof EMAIL_POOL_PROVIDER_IDS)[number];

export function isEmailPoolProviderId(value: string): value is EmailPoolProviderId {
  return (EMAIL_POOL_PROVIDER_IDS as readonly string[]).includes(value);
}

export interface SenderPoolAccountState {
  id: string;
  providerId: string;
  label: string;
  status: "connected" | "error" | "configuring";
  sendingEnabled: boolean;
  /** Quantidade aceita no período; null = ilimitado. */
  sendQuota: number | null;
  sendQuotaPeriod: EmailQuotaPeriod;
  /** Teto na última hora (janela móvel); null = ilimitado. */
  hourlyLimit: number | null;
  /** Desempate manual (menor = preferida). */
  priority: number;
  /** Enviados + reservados na última hora. */
  usedLastHour: number;
  /** Enviados + reservados no período da cota. */
  usedInQuotaPeriod: number;
}

export interface SenderCapacity {
  /** Ainda pode enviar agora (conectada, ativa e com folga nos dois tetos). */
  eligible: boolean;
  /** Folga até o limite da hora; null = ilimitado. */
  hourlyRemaining: number | null;
  /** Folga até a cota do período; null = ilimitado. */
  quotaRemaining: number | null;
  /** Menor folga entre os tetos; null = totalmente ilimitada. */
  remaining: number | null;
  /** Motivo de estar fora da rotação (para a tela); null = elegível. */
  blockedReason: "disabled" | "not_connected" | "hourly_limit" | "quota" | null;
}

export function senderCapacity(account: SenderPoolAccountState): SenderCapacity {
  const hourlyRemaining =
    account.hourlyLimit == null ? null : Math.max(0, account.hourlyLimit - account.usedLastHour);
  const quotaRemaining =
    account.sendQuota == null ? null : Math.max(0, account.sendQuota - account.usedInQuotaPeriod);
  const remaining =
    hourlyRemaining == null
      ? quotaRemaining
      : quotaRemaining == null
        ? hourlyRemaining
        : Math.min(hourlyRemaining, quotaRemaining);

  let blockedReason: SenderCapacity["blockedReason"] = null;
  if (!account.sendingEnabled) blockedReason = "disabled";
  else if (account.status !== "connected") blockedReason = "not_connected";
  else if (hourlyRemaining === 0) blockedReason = "hourly_limit";
  else if (quotaRemaining === 0) blockedReason = "quota";

  return { eligible: blockedReason === null, hourlyRemaining, quotaRemaining, remaining, blockedReason };
}

/**
 * Peso de distribuição: proporcional ao menor teto declarado. Conta sem
 * nenhum teto pesa como uma de 100/hora — entra na rotação em pé de
 * igualdade com contas limitadas típicas em vez de absorver tudo sozinha.
 */
const UNLIMITED_WEIGHT = 100;

export function senderWeight(account: SenderPoolAccountState): number {
  const caps = [account.hourlyLimit, account.sendQuota].filter(
    (v): v is number => v != null && v > 0,
  );
  return caps.length > 0 ? Math.min(...caps) : UNLIMITED_WEIGHT;
}

/**
 * Escolhe a próxima conta do pool.
 *
 * `batchSent` = quantos envios cada conta já fez NESTE lote (id → qtd).
 * O placar é (uso na hora + lote) / peso: vence o menor, ou seja, quem
 * está proporcionalmente mais folgado. Isso produz a distribuição
 * simultânea proporcional (500/h × 100/h ≈ 5:1) e alterna contas iguais.
 *
 * `excludeIds` tira contas já tentadas nesta entrega (fallback) ou que a
 * reserva recusou por limite (corrida com outro lote).
 */
export function chooseEmailSender<T extends SenderPoolAccountState>(
  accounts: readonly T[],
  batchSent: ReadonlyMap<string, number> = new Map(),
  excludeIds: ReadonlySet<string> = new Set(),
): T | null {
  let best: T | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const account of accounts) {
    if (excludeIds.has(account.id)) continue;
    if (!senderCapacity(account).eligible) continue;
    const sent = batchSent.get(account.id) ?? 0;
    const score = (account.usedLastHour + sent) / senderWeight(account);
    if (
      score < bestScore - 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 && best !== null && account.priority < best.priority)
    ) {
      best = account;
      bestScore = score;
    }
  }
  return best;
}

/** Valida cota/limite vindos da tela/API. Retorna a mensagem de erro ou null. */
export function validateSenderLimits(input: {
  sendQuota: number | null;
  sendQuotaPeriod: string;
  hourlyLimit: number | null;
}): string | null {
  if (!(EMAIL_QUOTA_PERIODS as readonly string[]).includes(input.sendQuotaPeriod)) {
    return "Período da cota inválido (dia, mês ou total).";
  }
  for (const [value, label] of [
    [input.sendQuota, "A quantidade da cota"],
    [input.hourlyLimit, "O limite por hora"],
  ] as const) {
    if (value == null) continue;
    if (!Number.isInteger(value) || value <= 0) {
      return `${label} deve ser um número inteiro maior que zero (ou vazio = ilimitado).`;
    }
    if (value > 10_000_000) return `${label} parece grande demais (máx. 10.000.000).`;
  }
  if (
    input.sendQuota != null &&
    input.hourlyLimit != null &&
    input.sendQuotaPeriod === "day" &&
    input.hourlyLimit > input.sendQuota
  ) {
    return "O limite por hora não pode ser maior que a cota diária da conta.";
  }
  return null;
}

/** Conta do pool como a tela enxerga (sem segredos, com uso atual). */
export interface EmailSenderAccountView {
  id: string;
  providerId: EmailPoolProviderId;
  providerName: string;
  label: string;
  status: "connected" | "error" | "configuring";
  sendingEnabled: boolean;
  sendQuota: number | null;
  sendQuotaPeriod: EmailQuotaPeriod;
  hourlyLimit: number | null;
  priority: number;
  lastError: string | null;
  lastValidatedAt: string | null;
  publicConfig: Record<string, string>;
  usedLastHour: number;
  usedInQuotaPeriod: number;
  blockedReason: SenderCapacity["blockedReason"];
}
