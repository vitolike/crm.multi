import { and, asc, count, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  campaignDeliveries,
  campaigns,
  companies,
  companyNiches,
  leads,
  niches,
  type Campaign,
  type CampaignAudience,
  type CampaignChannel,
  type CampaignDelivery,
  type CampaignTemplates,
  type Lead,
} from "@/db/schema";
import { conflict, notFound, unprocessable } from "./errors";
import { isTransientError, sendCampaignMessage } from "./campaign-providers";
import { renderTemplateValues } from "./email/compile";
import { dispatchCampaignSentEvent } from "./integrations/automation-events";
import { resolveSenders, type ResolvedSender } from "./integrations/connections";
import {
  completeEmailSend,
  reserveEmailSend,
  resolveEmailPool,
  type PoolSender,
} from "./email/sender-pool";
import { chooseEmailSender } from "./email/sender-pool-domain";
import type {
  CampaignCreateInput,
  CampaignListQuery,
  CampaignPatchInput,
  DeliveryListQuery,
} from "./validators";

/**
 * Servico de campanhas multicanal.
 * Fluxo: criar (draft) -> [agendar] -> enfileirar (snapshot de entregas
 * renderizadas por lead x canal) -> processar em lotes (status sending).
 * O processamento e retomavel: pausar/continuar, retry de falhas e o
 * dispatch por cron chamam todos `processCampaignBatch`.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCampaignUuid = (v: string) => UUID_RE.test(v);

export interface CampaignStats {
  pending: number;
  sent: number;
  simulated: number;
  failed: number;
  skipped: number;
  total: number;
}

const emptyStats = (): CampaignStats => ({
  pending: 0,
  sent: 0,
  simulated: 0,
  failed: 0,
  skipped: 0,
  total: 0,
});

const CHANNEL_NO_CONTACT: Record<CampaignChannel, string> = {
  email: "lead sem e-mail",
  whatsapp: "lead sem telefone/WhatsApp",
  sms: "lead sem telefone",
  telegram: "lead sem telegram_chat_id (metadata.telegram_chat_id)",
  voice: "lead sem telefone",
};

/* ------------------------------------------------------------------ API out */

export function campaignToApi(c: Campaign, stats?: CampaignStats) {
  return {
    id: c.id,
    company_id: c.companyId,
    niche_id: c.nicheId,
    name: c.name,
    description: c.description,
    channels: c.channels ?? [],
    templates: c.templates ?? {},
    audience: c.audience ?? {},
    status: c.status,
    scheduled_at: c.scheduledAt,
    started_at: c.startedAt,
    finished_at: c.finishedAt,
    enqueued_at: c.enqueuedAt,
    audience_count: c.audienceCount,
    created_by: c.createdBy,
    settings: c.settings ?? {},
    stats: stats ?? null,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  };
}

/* --------------------------------------------------------- template / contato */

/**
 * Variaveis: {{nome}} {{primeiro_nome}} {{email}} {{telefone}} {{empresa}}
 * {{nicho}} {{status}} {{score}} {{origem}} e qualquer chave do metadata do
 * lead, com ou sem prefixo: {{player_id}} / {{metadata.player_id}}.
 * Desconhecida -> string vazia.
 */
/** Valores simples substituíveis ({{...}}) de um lead — base do render de texto e de HTML. */
export function leadTemplateValues(
  lead: Lead,
  ctx: { companyName?: string | null; nicheName?: string | null } = {},
): Record<string, string> {
  return {
    nome: lead.name,
    nome_completo: lead.name,
    primeiro_nome: lead.name.trim().split(/\s+/)[0] ?? "",
    email: lead.email ?? "",
    telefone: lead.phone ?? "",
    phone: lead.phone ?? "",
    empresa: ctx.companyName ?? "",
    nicho: ctx.nicheName ?? "",
    status: lead.status,
    score: String(lead.score),
    origem: lead.source,
    source: lead.source,
  };
}

export function renderTemplate(
  text: string,
  lead: Lead,
  ctx: { companyName?: string | null; nicheName?: string | null } = {},
): string {
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  const scalar = (v: unknown): string =>
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const simple = leadTemplateValues(lead, ctx);
  return text.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, rawKey: string) => {
    const key = rawKey.toLowerCase();
    if (key in simple) return simple[key];
    const metaKey = key.startsWith("metadata.") ? key.slice("metadata.".length) : key;
    return scalar(meta[metaKey]);
  });
}

/**
 * Render seguro p/ HTML: valores do lead escapados (nunca injetam markup).
 * O template (HTML compilado do editor) já é seguro por construção.
 */
export function renderHtmlTemplate(
  html: string,
  lead: Lead,
  ctx: { companyName?: string | null; nicheName?: string | null } = {},
): string {
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  return renderTemplateValues(html, leadTemplateValues(lead, ctx), meta);
}

/** Config de e-mail por campanha (settings.email): provedor/From/reply-to. */
export interface CampaignEmailSettings {
  provider?: string | null;
  from_email?: string | null;
  from_name?: string | null;
  reply_to?: string | null;
}

export function campaignEmailSettings(campaign: Campaign): CampaignEmailSettings {
  const raw = (campaign.settings ?? {}) as Record<string, unknown>;
  const email = (raw.email ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    provider: str(email.provider),
    from_email: str(email.from_email),
    from_name: str(email.from_name),
    reply_to: str(email.reply_to),
  };
}

export function leadRecipient(lead: Lead, channel: CampaignChannel): string | null {
  if (channel === "email") return lead.email?.trim() || null;
  if (channel === "whatsapp" || channel === "sms" || channel === "voice") {
    const phone = lead.phone?.trim();
    return phone && phone.replace(/\D/g, "").length >= 8 ? phone : null;
  }
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  const chatId = meta.telegram_chat_id ?? meta.telegram_id ?? meta.chat_id ?? meta.telegram;
  const value = chatId === null || chatId === undefined ? "" : String(chatId).trim();
  return value || null;
}

export function isLeadOptedOut(lead: Lead, channel: CampaignChannel): boolean {
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  const truthy = (v: unknown) => v === true || v === "true";
  if (truthy(meta.optout) || truthy(meta.opt_out) || truthy(meta.unsubscribe)) return true;
  if (truthy(meta[`optout_${channel}`]) || truthy(meta[`opt_out_${channel}`])) return true;
  const list = meta.optout_channels;
  return Array.isArray(list) && list.map((v) => String(v).toLowerCase()).includes(channel);
}

/* ------------------------------------------------------------------ audiencia */

function audienceConditions(companyId: string, nicheId: string | null | undefined, audience: CampaignAudience) {
  const conditions = [eq(leads.companyId, companyId)];
  if (nicheId) conditions.push(eq(leads.nicheId, nicheId));
  if (audience.status) conditions.push(eq(leads.status, audience.status));
  if (audience.source) conditions.push(eq(leads.source, audience.source));
  if (audience.min_score != null) conditions.push(gte(leads.score, audience.min_score));
  if (audience.q) {
    const term = `%${audience.q}%`;
    conditions.push(
      or(ilike(leads.name, term), ilike(leads.email, term), ilike(leads.phone, term)) as never,
    );
  }
  if (Array.isArray(audience.lead_ids)) {
    conditions.push(
      audience.lead_ids.length > 0 ? inArray(leads.id, audience.lead_ids) : sql`false`,
    );
  }
  return conditions;
}

const channelPresenceCondition = (channel: CampaignChannel) => {
  switch (channel) {
    case "email":
      return sql`${leads.email} IS NOT NULL AND ${leads.email} <> ''`;
    case "whatsapp":
    case "sms":
    case "voice":
      return sql`${leads.phone} IS NOT NULL AND ${leads.phone} <> ''`;
    case "telegram":
      return sql`COALESCE(${leads.metadata}->>'telegram_chat_id', ${leads.metadata}->>'telegram_id', ${leads.metadata}->>'chat_id', '') <> ''`;
  }
};

export interface AudiencePreview {
  total: number;
  byChannel: Record<CampaignChannel, number>;
  sample: { id: string; name: string }[];
}

export async function previewAudience(input: {
  company_id: string;
  niche_id?: string | null;
  audience: CampaignAudience;
}): Promise<AudiencePreview> {
  const base = audienceConditions(input.company_id, input.niche_id, input.audience);
  const channels: CampaignChannel[] = ["whatsapp", "email", "sms", "telegram", "voice"];
  const [totalRows, sample, ...channelRows] = await Promise.all([
    db.select({ value: count() }).from(leads).where(and(...base)),
    db
      .select({ id: leads.id, name: leads.name })
      .from(leads)
      .where(and(...base))
      .orderBy(asc(leads.name))
      .limit(5),
    ...channels.map((ch) =>
      db
        .select({ value: count() })
        .from(leads)
        .where(and(...base, channelPresenceCondition(ch))),
    ),
  ]);
  const byChannel = channels.reduce(
    (acc, ch, i) => ({ ...acc, [ch]: channelRows[i]?.[0]?.value ?? 0 }),
    {} as Record<CampaignChannel, number>,
  );
  return { total: totalRows[0]?.value ?? 0, byChannel, sample };
}

async function resolveAudienceLeads(campaign: Campaign, limit?: number): Promise<Lead[]> {
  const conditions = audienceConditions(campaign.companyId, campaign.nicheId, campaign.audience ?? {});
  const query = db.select().from(leads).where(and(...conditions)).orderBy(asc(leads.createdAt), asc(leads.id));
  return limit ? query.limit(limit) : query;
}

/* ----------------------------------------------------------------- validacoes */

async function assertCompanyNiche(companyId: string, nicheId: string | null | undefined) {
  const companyRows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
  if (!companyRows[0]) throw unprocessable("Empresa informada nao existe.");
  if (!nicheId) return;
  const nicheRows = await db.select().from(niches).where(eq(niches.id, nicheId)).limit(1);
  if (!nicheRows[0]) throw unprocessable("Nicho informado nao existe.");
  const links = await db
    .select({ nicheId: companyNiches.nicheId })
    .from(companyNiches)
    .where(eq(companyNiches.companyId, companyId));
  if (links.length > 0 && !links.some((l) => l.nicheId === nicheId)) {
    throw unprocessable("Este nicho nao esta vinculado a empresa informada.");
  }
}

function pruneTemplates(
  channels: CampaignChannel[],
  templates: CampaignTemplates,
): CampaignTemplates {
  const out: CampaignTemplates = {};
  for (const ch of channels) {
    const tpl = templates[ch];
    if (!tpl?.body?.trim()) {
      throw unprocessable(`Canal "${ch}" selecionado sem mensagem (templates.${ch}.body).`);
    }
    out[ch] = {
      subject: tpl.subject ?? null,
      body: tpl.body,
      ...(tpl.html ? { html: tpl.html } : {}),
      ...(tpl.blocks ? { blocks: tpl.blocks } : {}),
      ...(tpl.preheader ? { preheader: tpl.preheader } : {}),
    };
  }
  return out;
}

function normalizeAudience(audience: CampaignAudience | undefined): CampaignAudience {
  return {
    status: audience?.status ?? null,
    source: audience?.source ?? null,
    q: audience?.q ?? null,
    min_score: audience?.min_score ?? null,
    lead_ids: audience?.lead_ids ?? null,
  };
}

async function nameMaps() {
  const [companyRows, nicheRows] = await Promise.all([
    db.select({ id: companies.id, name: companies.name }).from(companies),
    db.select({ id: niches.id, name: niches.name }).from(niches),
  ]);
  return {
    companyName: new Map(companyRows.map((c) => [c.id, c.name])),
    nicheName: new Map(nicheRows.map((n) => [n.id, n.name])),
  };
}

/* ---------------------------------------------------------------------- CRUD */

export async function createCampaign(input: CampaignCreateInput, createdBy?: string | null): Promise<Campaign> {
  const channels = [...new Set(input.channels)] as CampaignChannel[];
  await assertCompanyNiche(input.company_id, input.niche_id);
  const templates = pruneTemplates(channels, input.templates ?? {});
  const audience = normalizeAudience(input.audience);
  const scheduledAt = input.scheduled_at ? new Date(input.scheduled_at) : null;
  const preview = await previewAudience({ company_id: input.company_id, niche_id: input.niche_id, audience });

  const [row] = await db
    .insert(campaigns)
    .values({
      companyId: input.company_id,
      nicheId: input.niche_id ?? null,
      name: input.name,
      description: input.description ?? null,
      channels,
      templates,
      audience,
      status: scheduledAt ? "scheduled" : "draft",
      scheduledAt,
      audienceCount: preview.total,
      createdBy: createdBy ?? null,
      settings: input.settings ?? {},
    })
    .returning();
  return row;
}

export async function getCampaign(id: string): Promise<Campaign> {
  if (!isCampaignUuid(id)) throw notFound("Campanha");
  const rows = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!rows[0]) throw notFound("Campanha");
  return rows[0];
}

export async function getCampaignDetail(id: string) {
  const campaign = await getCampaign(id);
  const [companyRows, nicheRows] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, campaign.companyId)).limit(1),
    campaign.nicheId
      ? db.select().from(niches).where(eq(niches.id, campaign.nicheId)).limit(1)
      : Promise.resolve([]),
  ]);
  return { campaign, company: companyRows[0], niche: nicheRows[0] };
}

export interface CampaignListResult {
  items: { campaign: Campaign; stats: CampaignStats }[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export async function listCampaigns(q: CampaignListQuery): Promise<CampaignListResult> {
  const conditions = [];
  if (q.company_id) conditions.push(eq(campaigns.companyId, q.company_id));
  if (q.niche_id) conditions.push(eq(campaigns.nicheId, q.niche_id));
  if (q.status) conditions.push(eq(campaigns.status, q.status));
  if (q.channel) conditions.push(sql`${campaigns.channels} @> ${JSON.stringify([q.channel])}::jsonb`);
  if (q.q) {
    const term = `%${q.q}%`;
    conditions.push(or(ilike(campaigns.name, term), ilike(campaigns.description, term)) as never);
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const offset = (q.page - 1) * q.limit;

  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(campaigns)
      .where(where)
      .orderBy(desc(campaigns.createdAt))
      .limit(q.limit)
      .offset(offset),
    db.select({ value: count() }).from(campaigns).where(where),
  ]);

  const statsByCampaign = await getStatsForCampaigns(rows.map((r) => r.id));
  const total = totalRows[0]?.value ?? 0;
  return {
    items: rows.map((campaign) => ({ campaign, stats: statsByCampaign.get(campaign.id) ?? emptyStats() })),
    total,
    page: q.page,
    limit: q.limit,
    pages: Math.max(1, Math.ceil(total / q.limit)),
  };
}

export async function getStatsForCampaigns(ids: string[]): Promise<Map<string, CampaignStats>> {
  const map = new Map<string, CampaignStats>();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ campaignId: campaignDeliveries.campaignId, status: campaignDeliveries.status, value: count() })
    .from(campaignDeliveries)
    .where(inArray(campaignDeliveries.campaignId, ids))
    .groupBy(campaignDeliveries.campaignId, campaignDeliveries.status);
  for (const row of rows) {
    const stats = map.get(row.campaignId) ?? emptyStats();
    stats[row.status] = row.value;
    stats.total += row.value;
    map.set(row.campaignId, stats);
  }
  return map;
}

export async function getCampaignStats(id: string): Promise<CampaignStats> {
  const map = await getStatsForCampaigns([id]);
  return map.get(id) ?? emptyStats();
}

export async function updateCampaign(id: string, patch: CampaignPatchInput): Promise<Campaign> {
  const current = await getCampaign(id);
  if (current.enqueuedAt || (current.status !== "draft" && current.status !== "scheduled")) {
    throw conflict("Campanha ja entrou em envio e nao pode ser editada. Duplique-a para criar uma nova versao.");
  }
  const companyId = patch.company_id ?? current.companyId;
  const nicheId = patch.niche_id !== undefined ? patch.niche_id : current.nicheId;
  await assertCompanyNiche(companyId, nicheId);

  const channels = patch.channels
    ? ([...new Set(patch.channels)] as CampaignChannel[])
    : (current.channels ?? []);
  const templates = pruneTemplates(channels, {
    ...(current.templates ?? {}),
    ...(patch.templates ?? {}),
  });
  const audience = patch.audience
    ? normalizeAudience({ ...(current.audience ?? {}), ...patch.audience })
    : (current.audience ?? {});

  let scheduledAt = current.scheduledAt;
  let status: Campaign["status"] = current.status;
  if (patch.scheduled_at !== undefined) {
    scheduledAt = patch.scheduled_at ? new Date(patch.scheduled_at) : null;
    status = scheduledAt ? "scheduled" : "draft";
  }

  const needsRecount =
    patch.company_id !== undefined || patch.niche_id !== undefined || patch.audience !== undefined;
  const audienceCount = needsRecount
    ? (
        await previewAudience({ company_id: companyId, niche_id: nicheId, audience })
      ).total
    : current.audienceCount;

  const [row] = await db
    .update(campaigns)
    .set({
      ...(patch.company_id !== undefined ? { companyId } : {}),
      ...(patch.niche_id !== undefined ? { nicheId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      channels,
      templates,
      audience,
      scheduledAt,
      status,
      audienceCount,
      ...(patch.settings !== undefined ? { settings: patch.settings } : {}),
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, current.id))
    .returning();
  return row;
}

export async function deleteCampaign(id: string): Promise<void> {
  const current = await getCampaign(id);
  if (current.status === "sending") {
    throw conflict("Campanha em envio nao pode ser excluida. Pause ou cancele-a primeiro.");
  }
  await db.delete(campaigns).where(eq(campaigns.id, current.id));
}

export async function duplicateCampaign(id: string, createdBy?: string | null): Promise<Campaign> {
  const current = await getCampaign(id);
  const copy = await createCampaign(
    {
      company_id: current.companyId,
      niche_id: current.nicheId,
      name: `${current.name.slice(0, 150)} (cópia)`,
      description: current.description ?? undefined,
      channels: current.channels ?? [],
      templates: current.templates ?? {},
      audience: current.audience ?? {},
      scheduled_at: undefined,
      settings: current.settings ?? {},
    },
    createdBy,
  );
  return copy;
}

/* --------------------------------------------------------------------- envio */

export async function enqueueCampaign(campaign: Campaign): Promise<{ audience: number; deliveries: number }> {
  if (campaign.enqueuedAt) {
    const stats = await getCampaignStats(campaign.id);
    return { audience: campaign.audienceCount, deliveries: stats.total };
  }
  const [audienceLeads, { companyName, nicheName }] = await Promise.all([
    resolveAudienceLeads(campaign),
    nameMaps(),
  ]);

  type Row = typeof campaignDeliveries.$inferInsert;
  const rows: Row[] = [];
  for (const lead of audienceLeads) {
    const ctx = {
      companyName: companyName.get(lead.companyId) ?? null,
      nicheName: nicheName.get(lead.nicheId) ?? null,
    };
    for (const channel of campaign.channels ?? []) {
      const tpl = campaign.templates?.[channel];
      if (!tpl) continue;
      const recipient = leadRecipient(lead, channel);
      const optedOut = isLeadOptedOut(lead, channel);
      rows.push({
        campaignId: campaign.id,
        leadId: lead.id,
        channel,
        recipient: recipient ?? "",
        subject: tpl.subject ? renderTemplate(tpl.subject, lead, ctx) : null,
        body: renderTemplate(tpl.body, lead, ctx),
        html:
          channel === "email" && tpl.html
            ? renderHtmlTemplate(tpl.html, lead, ctx)
            : null,
        status: optedOut ? "skipped" : recipient ? "pending" : "skipped",
        error: optedOut ? `opt-out (${channel})` : recipient ? null : CHANNEL_NO_CONTACT[channel],
      });
    }
  }

  for (let i = 0; i < rows.length; i += 500) {
    await db
      .insert(campaignDeliveries)
      .values(rows.slice(i, i + 500))
      .onConflictDoNothing({
        target: [campaignDeliveries.campaignId, campaignDeliveries.leadId, campaignDeliveries.channel],
      });
  }

  await db
    .update(campaigns)
    .set({ enqueuedAt: new Date(), audienceCount: audienceLeads.length, updatedAt: new Date() })
    .where(eq(campaigns.id, campaign.id));

  return { audience: audienceLeads.length, deliveries: rows.length };
}

export interface ProcessSummary {
  campaignId: string;
  processed: number;
  sent: number;
  simulated: number;
  failed: number;
  /** Entregas de e-mail aguardando capacidade do pool (cota/limite-hora). */
  deferred: number;
  remaining: number;
  status: Campaign["status"];
}

export async function processCampaignBatch(campaignId: string, limit = 200): Promise<ProcessSummary> {
  const campaign = await getCampaign(campaignId);
  const pendingCount = async () => {
    const [row] = await db
      .select({ value: count() })
      .from(campaignDeliveries)
      .where(and(eq(campaignDeliveries.campaignId, campaignId), eq(campaignDeliveries.status, "pending")));
    return row?.value ?? 0;
  };

  if (campaign.status !== "sending") {
    return {
      campaignId,
      processed: 0,
      sent: 0,
      simulated: 0,
      failed: 0,
      deferred: 0,
      remaining: await pendingCount(),
      status: campaign.status,
    };
  }

  const batch: CampaignDelivery[] = await db
    .select()
    .from(campaignDeliveries)
    .where(and(eq(campaignDeliveries.campaignId, campaignId), eq(campaignDeliveries.status, "pending")))
    .orderBy(asc(campaignDeliveries.createdAt), asc(campaignDeliveries.id))
    .limit(limit);

  // Remetentes por canal (ordem do registry): conexões da empresa
  // (status connected) primeiro, depois .env global. Fallback para o
  // próximo provedor só em erro transitório (timeout/429/5xx).
  const senders: ResolvedSender[] = await resolveSenders(campaign.companyId).catch(() => []);
  const emailSettings = campaignEmailSettings(campaign);
  const sendersByChannel = new Map<CampaignChannel, ResolvedSender[]>();
  for (const s of senders) {
    if (s.channel === "ai" || s.channel === "social" || s.channel === "automation") continue; // IA/social/automação não enviam campanhas
    // Override de remetente da campanha (settings.email): From da campanha
    // vence o From padrão da conexão; o provedor escolhido vai p/ frente.
    let sender = s;
    if (s.channel === "email" && (emailSettings.from_email || emailSettings.from_name)) {
      sender = {
        ...s,
        config: {
          ...s.config,
          ...(emailSettings.from_email ? { fromEmail: emailSettings.from_email } : {}),
          ...(emailSettings.from_name ? { fromName: emailSettings.from_name } : {}),
        },
      };
    }
    const list = sendersByChannel.get(s.channel) ?? [];
    list.push(sender);
    sendersByChannel.set(s.channel, list);
  }
  if (emailSettings.provider) {
    const emailList = sendersByChannel.get("email") ?? [];
    const chosen = emailList.filter((s) => s.providerId === emailSettings.provider);
    if (chosen.length > 0) {
      sendersByChannel.set("email", [...chosen, ...emailList.filter((s) => s.providerId !== emailSettings.provider)]);
    }
  }

  // Pool de e-mail (0016): com contas cadastradas, o canal e-mail envia
  // SOMENTE pelo pool — várias contas simultâneas, cada uma com sua cota e
  // limite por hora. Provedor fixado na campanha restringe o pool àquele
  // serviço (todas as contas dele). Sem contas, vale o legado acima.
  const emailPool = await resolveEmailPool(campaign.companyId).catch((err) => {
    console.error("[campaigns] pool de e-mail indisponível, usando legado:", err);
    return { hasAccounts: false, senders: [] as PoolSender[] };
  });
  const poolSenders: PoolSender[] = (
    emailSettings.provider
      ? emailPool.senders.filter((s) => s.providerId === emailSettings.provider)
      : emailPool.senders
  ).map((s) =>
    emailSettings.from_email || emailSettings.from_name
      ? {
          ...s,
          config: {
            ...s.config,
            ...(emailSettings.from_email ? { fromEmail: emailSettings.from_email } : {}),
            ...(emailSettings.from_name ? { fromName: emailSettings.from_name } : {}),
          },
        }
      : s,
  );
  const poolBatchSent = new Map<string, number>();

  let processed = 0;
  let sent = 0;
  let simulated = 0;
  let failed = 0;
  let deferred = 0;

  for (const delivery of batch) {
    // Pausa/cancelamento no meio do lote interrompe o processamento.
    const [fresh] = await db
      .select({ status: campaigns.status })
      .from(campaigns)
      .where(eq(campaigns.id, campaignId))
      .limit(1);
    if (!fresh || fresh.status !== "sending") break;

    const sendInput = {
      channel: delivery.channel,
      recipient: delivery.recipient,
      subject: delivery.subject,
      body: delivery.body,
      html: delivery.html,
      replyTo: emailSettings.reply_to,
    };

    let result: Awaited<ReturnType<typeof sendCampaignMessage>> | null = null;
    let senderAccount: PoolSender | null = null;

    if (delivery.channel === "email" && emailPool.hasAccounts) {
      // Distribuição simultânea proporcional à capacidade de cada conta.
      // Reserva atômica por envio: quem bate cota/limite-hora sai da
      // rotação; sem conta com folga, a entrega fica pendente (deferred)
      // e o dispatch retoma quando a janela liberar — nunca falha nem
      // vira "simulado" por falta de capacidade.
      const tried = new Set<string>();
      const attemptErrors: string[] = [];
      while (true) {
        const account = chooseEmailSender(poolSenders, poolBatchSent, tried);
        if (!account) break;
        const eventId = await reserveEmailSend({
          companyId: campaign.companyId,
          accountId: account.id,
          providerId: account.providerId,
          campaignDeliveryId: delivery.id,
          kind: "campaign",
        }).catch((err) => {
          console.error("[campaigns] reserva do pool falhou:", err);
          return null;
        });
        if (!eventId) {
          // Outro lote consumiu a folga (ou a conta foi desativada agora).
          tried.add(account.id);
          continue;
        }
        const attempt = await sendCampaignMessage(sendInput, account);
        await completeEmailSend(eventId, attempt.ok && !attempt.simulated, attempt.error).catch(
          (err) => console.error("[campaigns] fechar reserva do pool falhou:", err),
        );
        senderAccount = account;
        result = attempt;
        if (attempt.ok) {
          poolBatchSent.set(account.id, (poolBatchSent.get(account.id) ?? 0) + 1);
          account.usedLastHour += 1;
          account.usedInQuotaPeriod += 1;
          break;
        }
        tried.add(account.id);
        if (!isTransientError(attempt.error)) break;
        attemptErrors.push(`${account.label}: ${attempt.error}`);
        // Erro transitório: tenta outra conta do pool com folga.
        result = null;
      }
      if (!result && attemptErrors.length > 0) {
        // Todas as contas com folga falharam com erro transitório: é falha
        // da entrega (retry manual/dispatch de falhas), não espera de cota.
        result = {
          ok: false,
          provider: senderAccount?.providerId ?? "email-pool",
          providerMessageId: null,
          error: attemptErrors.join(" | ").slice(0, 500),
        };
      }
      if (!result) {
        deferred++;
        continue;
      }
    } else {
      const channelSenders = sendersByChannel.get(delivery.channel) ?? [];
      result = await sendCampaignMessage(sendInput, channelSenders[0] ?? null);
      // Fallback entre provedores do mesmo canal apenas em erro transitório
      // (timeout/rede, 429, 5xx); erro de conteúdo falha sem tentar o próximo.
      const attemptErrors: string[] = [];
      for (let i = 1; !result.ok && isTransientError(result.error) && i < channelSenders.length; i++) {
        attemptErrors.push(`${channelSenders[i - 1].providerId}: ${result.error}`);
        result = await sendCampaignMessage(sendInput, channelSenders[i]);
      }
      if (!result.ok && attemptErrors.length > 0) {
        result = { ...result, error: [...attemptErrors, `${result.provider}: ${result.error}`].join(" | ").slice(0, 500) };
      }
    }

    const status = result.ok ? (result.simulated ? "simulated" : "sent") : "failed";
    await db
      .update(campaignDeliveries)
      .set({
        status,
        provider: result.provider,
        providerMessageId: result.providerMessageId,
        senderAccountId: senderAccount?.id ?? null,
        senderLabel: senderAccount?.label ?? null,
        error: result.error,
        attempts: delivery.attempts + 1,
        sentAt: result.ok ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(campaignDeliveries.id, delivery.id));

    processed++;
    if (status === "sent") sent++;
    else if (status === "simulated") simulated++;
    else failed++;
  }

  const remaining = await pendingCount();
  let finalStatus: Campaign["status"] = campaign.status;
  if (remaining === 0) {
    const stats = await getCampaignStats(campaignId);
    finalStatus = stats.sent + stats.simulated === 0 && stats.failed > 0 ? "failed" : "completed";
    const [finished] = await db
      .update(campaigns)
      .set({ status: finalStatus, finishedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.status, "sending")))
      .returning();
    // campaign.sent p/ Zapier/n8n: só na transição p/ completed e uma única
    // vez (finished só vem quando ESTE lote fez o update sending->completed).
    // Best-effort (nunca lança) — campanha "failed" não dispara.
    if (finished && finalStatus === "completed") {
      await dispatchCampaignSentEvent(finished, stats);
    }
  }

  return { campaignId, processed, sent, simulated, failed, deferred, remaining, status: finalStatus };
}

export async function sendCampaignNow(id: string, limit = 200): Promise<ProcessSummary> {
  const campaign = await getCampaign(id);
  if (campaign.status === "completed" || campaign.status === "cancelled") {
    throw conflict(`Campanha ja esta ${campaign.status === "completed" ? "concluida" : "cancelada"} e nao pode ser enviada.`);
  }
  if (campaign.status === "failed") {
    throw conflict("Campanha falhou em todas as entregas. Use \"reenviar falhas\" ou duplique a campanha.");
  }
  if (campaign.status !== "sending") {
    await db
      .update(campaigns)
      .set({
        status: "sending",
        startedAt: campaign.startedAt ?? new Date(),
        finishedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, id));
  }
  const fresh = await getCampaign(id);
  if (!fresh.enqueuedAt) await enqueueCampaign(fresh);
  return processCampaignBatch(id, limit);
}

export async function pauseCampaign(id: string): Promise<Campaign> {
  const current = await getCampaign(id);
  if (current.status !== "sending" && current.status !== "scheduled") {
    throw conflict("Somente campanhas agendadas ou em envio podem ser pausadas.");
  }
  const [row] = await db
    .update(campaigns)
    .set({ status: "paused", updatedAt: new Date() })
    .where(eq(campaigns.id, id))
    .returning();
  return row;
}

export async function cancelCampaign(id: string): Promise<Campaign> {
  const current = await getCampaign(id);
  if (["completed", "failed", "cancelled"].includes(current.status)) {
    throw conflict("Campanha ja foi concluida/falhou/cancelada e nao pode ser cancelada.");
  }
  await db
    .update(campaignDeliveries)
    .set({ status: "skipped", error: "campanha cancelada antes do envio", updatedAt: new Date() })
    .where(and(eq(campaignDeliveries.campaignId, id), eq(campaignDeliveries.status, "pending")));
  const [row] = await db
    .update(campaigns)
    .set({ status: "cancelled", finishedAt: new Date(), updatedAt: new Date() })
    .where(eq(campaigns.id, id))
    .returning();
  return row;
}

export async function scheduleCampaign(id: string, when: Date): Promise<Campaign> {
  const current = await getCampaign(id);
  if (current.enqueuedAt || (current.status !== "draft" && current.status !== "scheduled")) {
    throw conflict("Somente rascunhos/agendadas (ainda nao enviadas) podem ser agendadas.");
  }
  const [row] = await db
    .update(campaigns)
    .set({ status: "scheduled", scheduledAt: when, updatedAt: new Date() })
    .where(eq(campaigns.id, id))
    .returning();
  return row;
}

export async function retryFailedCampaign(id: string, limit = 200): Promise<ProcessSummary> {
  const current = await getCampaign(id);
  if (current.status === "cancelled" || current.status === "draft") {
    throw conflict("Campanha sem entregas nao pode ser reenviada.");
  }
  const requeued = await db
    .update(campaignDeliveries)
    .set({ status: "pending", error: null, providerMessageId: null, sentAt: null, updatedAt: new Date() })
    .where(and(eq(campaignDeliveries.campaignId, id), eq(campaignDeliveries.status, "failed")))
    .returning({ id: campaignDeliveries.id });
  if (requeued.length === 0) {
    throw conflict("Nenhuma entrega falhada para reenviar.");
  }
  await db
    .update(campaigns)
    .set({ status: "sending", finishedAt: null, updatedAt: new Date() })
    .where(eq(campaigns.id, id));
  return processCampaignBatch(id, limit);
}

/**
 * Cron externo (1 chamada/min): processa campanhas agendadas vencidas e
 * continua lotes de campanhas `sending` com pendencias.
 * Ex.: curl -X POST /api/v1/campaigns/dispatch -H "Authorization: Bearer ..."
 */
export async function dispatchDueCampaigns(
  limitPerCampaign = 100,
  companyId?: string | null,
): Promise<ProcessSummary[]> {
  const now = new Date();
  const dueCondition = or(
    and(eq(campaigns.status, "scheduled"), sql`${campaigns.scheduledAt} <= ${now.toISOString()}::timestamptz`),
    eq(campaigns.status, "sending"),
  );
  const due: { id: string }[] = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(companyId ? and(dueCondition, eq(campaigns.companyId, companyId)) : dueCondition)
    .orderBy(asc(campaigns.scheduledAt), asc(campaigns.createdAt))
    .limit(20);

  const summaries: ProcessSummary[] = [];
  for (const row of due) {
    try {
      summaries.push(await sendCampaignNow(row.id, limitPerCampaign));
    } catch (err) {
      console.error("[campaigns/dispatch]", row.id, err);
    }
  }
  return summaries;
}

/* ------------------------------------------------------------------ entregas */

export interface DeliveryListResult {
  items: (CampaignDelivery & { leadName: string; leadEmail: string | null; leadPhone: string | null })[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export async function listDeliveries(campaignId: string, q: DeliveryListQuery): Promise<DeliveryListResult> {
  await getCampaign(campaignId);
  const conditions = [eq(campaignDeliveries.campaignId, campaignId)];
  if (q.channel) conditions.push(eq(campaignDeliveries.channel, q.channel));
  if (q.status) conditions.push(eq(campaignDeliveries.status, q.status));
  const where = and(...conditions);
  const offset = (q.page - 1) * q.limit;

  const [rows, totalRows] = await Promise.all([
    db
      .select({
        delivery: campaignDeliveries,
        leadName: leads.name,
        leadEmail: leads.email,
        leadPhone: leads.phone,
      })
      .from(campaignDeliveries)
      .innerJoin(leads, eq(campaignDeliveries.leadId, leads.id))
      .where(where)
      .orderBy(asc(campaignDeliveries.createdAt), asc(campaignDeliveries.id))
      .limit(q.limit)
      .offset(offset),
    db.select({ value: count() }).from(campaignDeliveries).where(where),
  ]);

  const total = totalRows[0]?.value ?? 0;
  return {
    items: rows.map((r) => ({ ...r.delivery, leadName: r.leadName, leadEmail: r.leadEmail, leadPhone: r.leadPhone })),
    total,
    page: q.page,
    limit: q.limit,
    pages: Math.max(1, Math.ceil(total / q.limit)),
  };
}

/** Renderizacao de exemplo (primeiro lead da audiencia) para previa na tela. */
export async function exampleRender(campaign: Campaign) {
  const [lead] = await resolveAudienceLeads(campaign, 1);
  if (!lead) return null;
  const { companyName, nicheName } = await nameMaps();
  const ctx = {
    companyName: companyName.get(lead.companyId) ?? null,
    nicheName: nicheName.get(lead.nicheId) ?? null,
  };
  const rendered: Partial<Record<CampaignChannel, { subject: string | null; body: string }>> = {};
  for (const channel of campaign.channels ?? []) {
    const tpl = campaign.templates?.[channel];
    if (!tpl) continue;
    rendered[channel] = {
      subject: tpl.subject ? renderTemplate(tpl.subject, lead, ctx) : null,
      body: renderTemplate(tpl.body, lead, ctx),
    };
  }
  return { lead: { id: lead.id, name: lead.name }, rendered };
}
