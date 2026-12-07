import type { Campaign, Lead } from "@/db/schema";
import { resolveSenders, type ResolvedSender } from "./connections";

/**
 * Disparo de eventos do CRM para automações (Zapier/n8n) conectadas.
 *
 * Eventos: `lead.created`, `lead.updated`, `campaign.sent`.
 * Destinatários: provedores `zapier`/`n8n` com status "connected" para a
 * empresa (ou configurados via .env) — ver connections.ts/resolveSenders.
 *
 * Contrato: disparo é best-effort e NUNCA derruba o fluxo chamador
 * (criar lead, enviar campanha). Falha de rede/HTTP só é registrada em log
 * (sem URL/token/payload) e contada no resultado. Sem retry: reenvie o
 * evento manualmente se o workflow ficar fora do ar (o `event_id` permite
 * deduplicação no receptor).
 */

export const AUTOMATION_EVENT_TYPES = ["lead.created", "lead.updated", "campaign.sent"] as const;
export type AutomationEventType = (typeof AUTOMATION_EVENT_TYPES)[number];

export interface AutomationDispatchResult {
  /** provedores de automação encontrados (zapier/n8n) */
  providers: string[];
  sent: number;
  failed: number;
}

const TIMEOUT_MS = 10_000;

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/* --------------------------------------------------------------- payloads */

export function leadEventPayload(
  lead: Lead,
  event: Extract<AutomationEventType, "lead.created" | "lead.updated">,
  opts: { actor?: string | null; at?: Date; eventId?: string } = {},
): Record<string, unknown> {
  return {
    source: "crm-multi",
    event,
    event_id: opts.eventId ?? crypto.randomUUID(),
    timestamp: iso(opts.at ?? new Date()),
    actor: opts.actor ?? null,
    company_id: lead.companyId,
    lead: {
      id: lead.id,
      company_id: lead.companyId,
      niche_id: lead.nicheId,
      name: lead.name,
      document: lead.document,
      cpf: lead.cpf,
      email: lead.email,
      phone: lead.phone,
      status: lead.status,
      source: lead.source,
      score: lead.score,
      assigned_to: lead.assignedTo,
      notes: lead.notes,
      channel: lead.chatChannel,
      channel_user_id: lead.channelUserId,
      metadata: lead.metadata ?? {},
      last_activity_at: iso(lead.lastActivityAt),
      first_interaction_at: iso(lead.firstInteractionAt),
      last_interaction_at: iso(lead.lastInteractionAt),
      created_at: iso(lead.createdAt),
      updated_at: iso(lead.updatedAt),
    },
  };
}

export interface CampaignSentStats {
  sent: number;
  simulated: number;
  failed: number;
  skipped: number;
  total: number;
}

export function campaignSentPayload(
  campaign: Campaign,
  stats: CampaignSentStats,
  opts: { at?: Date; eventId?: string } = {},
): Record<string, unknown> {
  return {
    source: "crm-multi",
    event: "campaign.sent" satisfies AutomationEventType,
    event_id: opts.eventId ?? crypto.randomUUID(),
    timestamp: iso(opts.at ?? new Date()),
    company_id: campaign.companyId,
    campaign: {
      id: campaign.id,
      company_id: campaign.companyId,
      niche_id: campaign.nicheId,
      name: campaign.name,
      description: campaign.description,
      channels: campaign.channels ?? [],
      status: campaign.status,
      audience_count: campaign.audienceCount,
      created_by: campaign.createdBy,
      scheduled_at: iso(campaign.scheduledAt),
      started_at: iso(campaign.startedAt),
      finished_at: iso(campaign.finishedAt),
      created_at: iso(campaign.createdAt),
      updated_at: iso(campaign.updatedAt),
      stats: {
        sent: stats.sent,
        simulated: stats.simulated,
        failed: stats.failed,
        skipped: stats.skipped,
        total: stats.total,
      },
    },
  };
}

/* ------------------------------------------------------------------ envio */

function isAutomationSender(sender: ResolvedSender): boolean {
  return sender.providerId === "zapier" || sender.providerId === "n8n";
}

/** POST de um evento para UM provedor de automação. Lança em erro HTTP/rede. */
export async function sendToAutomationProvider(
  sender: ResolvedSender,
  payload: Record<string, unknown>,
): Promise<void> {
  const url = sender.config.webhookUrl?.trim() ?? "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("URL de webhook inválida");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL de webhook precisa ser http(s)");
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const authToken = sender.config.authToken?.trim();
  if (sender.providerId === "n8n" && authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // Só o status: corpo de resposta/URL podem conter dados sensíveis.
    throw new Error(`HTTP ${res.status}`);
  }
}

/**
 * Envia `payload` para todos os Zapier/n8n conectados da empresa.
 * Nunca lança: retorna contagem de sucessos/falhas por provedor.
 */
export async function sendAutomationEvent(
  companyId: string | null,
  payload: Record<string, unknown>,
): Promise<AutomationDispatchResult> {
  const result: AutomationDispatchResult = { providers: [], sent: 0, failed: 0 };
  if (!companyId) return result;
  let senders: ResolvedSender[];
  try {
    senders = (await resolveSenders(companyId)).filter(isAutomationSender);
  } catch (err) {
    console.error("[automation-events] falha ao resolver automações:", err instanceof Error ? err.message : err);
    return result;
  }
  result.providers = senders.map((s) => s.providerId);
  const settled = await Promise.allSettled(senders.map((s) => sendToAutomationProvider(s, payload)));
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") {
      result.sent++;
    } else {
      result.failed++;
      const reason = r.reason instanceof Error ? r.reason.message : String(r.reason);
      console.error(`[automation-events] ${senders[i].providerId} falhou (${reason})`);
    }
  });
  if (result.failed > 0) {
    console.error(
      `[automation-events] evento ${String(payload.event ?? "?")} para empresa ${companyId}: ${result.sent} ok, ${result.failed} falha(s)`,
    );
  }
  return result;
}

/** Dispara lead.created/lead.updated (best-effort). Nunca lança. */
export async function dispatchLeadEvent(
  lead: Lead,
  event: Extract<AutomationEventType, "lead.created" | "lead.updated">,
  actor?: string | null,
): Promise<AutomationDispatchResult> {
  return sendAutomationEvent(lead.companyId, leadEventPayload(lead, event, { actor }));
}

/** Dispara campaign.sent (best-effort). Nunca lança. */
export async function dispatchCampaignSentEvent(
  campaign: Campaign,
  stats: CampaignSentStats,
): Promise<AutomationDispatchResult> {
  return sendAutomationEvent(campaign.companyId, campaignSentPayload(campaign, stats));
}
