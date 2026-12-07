import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  campaignDeliveries, campaigns, chatConversations, companies, cxAgentProfiles, cxApprovals,
  cxArticles, cxArticleFeedback, cxArticleVersions, cxBotConversations, cxBots, cxEmailEvents,
  cxFaqEntries, cxJourneyEnrollments, cxJourneys, cxLeadScoringRules, cxOutboxEvents, cxAuditLog,
  cxRoutingRules, cxSegments, cxTicketArticleLinks, cxTicketEvents, cxTicketMessages, cxTickets,
  cxTranscriptions, cxWorkflowRuns, cxWorkflows, leads,
  type CxTicketRow,
} from "@/db/schema";
import { AppError, notFound, unprocessable } from "@/lib/errors";
import { sendCampaignMessage } from "@/lib/campaign-providers";
import {
  BEHAVIOR_POINTS, MQL_THRESHOLD, bm25Like, cosine, embed, evalCondition, hybridScore,
  pickAgent, redactPii, scoreLead, sentimentOf, slaDue, validateCondition,
  type SegmentDefinition, evalSegment,
} from "./domain";

/* ------------------------------------------------------- outbox + auditoria */
export async function emitEvent(
  companyId: string, actor: string, type: string,
  payload: Record<string, unknown>, entity = "", entityId = "",
): Promise<void> {
  await db.insert(cxOutboxEvents).values({ companyId, type, payload });
  await db.insert(cxAuditLog).values({ companyId, actor, action: type, entity, entityId, detail: payload });
}

export function ticketToApi(t: CxTicketRow) {
  return {
    id: t.id, company_id: t.companyId, niche_id: t.nicheId, lead_id: t.leadId,
    conversation_id: t.conversationId, subject: t.subject, description: t.description,
    status: t.status, priority: t.priority, channel: t.channel, queue_id: t.queueId,
    assignee_id: t.assigneeId, tags: t.tags, sentiment: t.sentiment,
    first_response_due: t.firstResponseDue, resolution_due: t.resolutionDue,
    first_responded_at: t.firstRespondedAt, resolved_at: t.resolvedAt, csat: t.csat,
    viewing_by: t.viewingBy, created_by: t.createdBy, created_at: t.createdAt, updated_at: t.updatedAt,
  };
}

async function leadPlan(leadId: string | null): Promise<string> {
  if (!leadId) return "free";
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  const plan = (lead?.metadata as Record<string, unknown> | undefined)?.plan;
  return typeof plan === "string" ? plan : "free";
}

export function leadCtx(lead: typeof leads.$inferSelect, openTickets: number) {
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  return {
    id: lead.id, name: lead.name, email: lead.email ?? "", phone: lead.phone ?? "",
    status: lead.status, source: lead.source, score: lead.score,
    plan: typeof meta.plan === "string" ? meta.plan : "free",
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    open_tickets: openTickets,
    lead_stage: lead.status,
    last_engagement_at: lead.lastInteractionAt?.toISOString() ?? null,
    attributes: meta,
  };
}

/* ---------------------------------------------------------------- tickets */
export interface CreateTicketInput {
  subject: string; description?: string; channel?: string; priority?: string;
  leadId?: string | null; conversationId?: string | null; nicheId?: string | null;
  tags?: string[]; assigneeId?: string | null; queueId?: string | null;
}

export async function createTicket(companyId: string, actor: string, input: CreateTicketInput): Promise<CxTicketRow> {
  const plan = await leadPlan(input.leadId ?? null);
  const now = new Date();
  const { firstResponseDue, resolutionDue } = slaDue(input.priority ?? "normal", now, plan);
  const [ticket] = await db.insert(cxTickets).values({
    companyId, nicheId: input.nicheId ?? undefined, leadId: input.leadId ?? undefined,
    conversationId: input.conversationId ?? undefined, subject: input.subject,
    description: input.description ?? "", channel: input.channel ?? "web_form",
    priority: (input.priority as CxTicketRow["priority"]) ?? "normal",
    tags: input.tags ?? [], assigneeId: input.assigneeId ?? undefined, queueId: input.queueId ?? undefined,
    sentiment: sentimentOf(`${input.subject} ${input.description ?? ""}`),
    firstResponseDue, resolutionDue, createdBy: actor,
  }).returning();
  if (input.description) {
    await db.insert(cxTicketMessages).values({
      companyId, ticketId: ticket.id, direction: "in", author: "customer",
      body: input.description, channel: input.channel ?? "web_form",
    });
  }
  await db.insert(cxTicketEvents).values({ companyId, ticketId: ticket.id, type: "created", payload: { channel: ticket.channel }, actor });
  await emitEvent(companyId, actor, "ticket.created", { ticket_id: ticket.id, lead_id: ticket.leadId }, "ticket", ticket.id);
  return ticket;
}

export async function getTicket(companyId: string, ticketId: string): Promise<CxTicketRow> {
  const [t] = await db.select().from(cxTickets)
    .where(and(eq(cxTickets.id, ticketId), eq(cxTickets.companyId, companyId))).limit(1);
  if (!t || t.deletedAt) throw notFound("Ticket");
  return t;
}

/** Roteamento: aplica a 1ª regra ativa que casa (por priority) + estratégia de atribuição. */
export async function applyRouting(companyId: string, actor: string, ticket: CxTicketRow) {
  const [lead] = ticket.leadId
    ? await db.select().from(leads).where(eq(leads.id, ticket.leadId)).limit(1)
    : [undefined];
  const ctx: Record<string, unknown> = {
    channel: ticket.channel, priority: ticket.priority, status: ticket.status,
    customer: { plan: lead ? leadCtx(lead, 0).plan : "free", email: lead?.email ?? "" },
    "customer.plan": lead ? leadCtx(lead, 0).plan : "free",
    lead: lead ? { score: lead.score, status: lead.status, source: lead.source } : {},
  };
  const rules = await db.select().from(cxRoutingRules)
    .where(and(eq(cxRoutingRules.companyId, companyId), eq(cxRoutingRules.isActive, true)))
    .orderBy(asc(cxRoutingRules.priority), asc(cxRoutingRules.createdAt));
  const logs: unknown[] = [];
  for (const rule of rules) {
    let matched = false;
    try { matched = rule.condition ? evalCondition(rule.condition, ctx) : false; }
    catch (err) { logs.push({ rule_id: rule.id, error: err instanceof Error ? err.message : String(err) }); continue; }
    if (!matched) continue;
    const acts = (rule.actions ?? {}) as Record<string, unknown>;
    const patch: Partial<CxTicketRow> = {};
    if (typeof acts.assign_queue === "string") patch.queueId = acts.assign_queue;
    if (typeof acts.assign_agent === "string") patch.assigneeId = acts.assign_agent;
    if (typeof acts.set_priority === "string") patch.priority = acts.set_priority as CxTicketRow["priority"];
    if (Array.isArray(acts.add_tags)) patch.tags = Array.from(new Set([...(ticket.tags ?? []), ...acts.add_tags.map(String)]));
    if (typeof acts.strategy === "string") {
      const assignee = await pickAgentDb(companyId, acts.strategy, ticket);
      if (assignee) patch.assigneeId = assignee;
    }
    if (Object.keys(patch).length) {
      await db.update(cxTickets).set({ ...patch, updatedAt: new Date() }).where(eq(cxTickets.id, ticket.id));
    }
    if (typeof acts.webhook === "string") {
      await emitEvent(companyId, actor, "webhook.call", { url: acts.webhook, ticket_id: ticket.id });
    }
    if (typeof acts.workflow_id === "string") {
      await runWorkflow(companyId, actor, acts.workflow_id, { ticket_id: ticket.id });
    }
    logs.push({ rule_id: rule.id, name: rule.name, matched: true, actions: acts });
    await emitEvent(companyId, actor, "ticket.routed", { ticket_id: ticket.id, rule_id: rule.id });
    break;
  }
  return logs;
}

async function pickAgentDb(companyId: string, strategy: string, ticket: CxTicketRow): Promise<string | null> {
  const agents = await db.select().from(cxAgentProfiles)
    .where(and(eq(cxAgentProfiles.companyId, companyId), eq(cxAgentProfiles.isActive, true)));
  const withCounts = [];
  for (const a of agents) {
    const open = await db.select({ id: cxTickets.id }).from(cxTickets)
      .where(and(eq(cxTickets.companyId, companyId), eq(cxTickets.assigneeId, a.userId)));
    withCounts.push({ userId: a.userId, capacity: a.capacity, openCount: open.length, skills: a.skills ?? [] });
  }
  return pickAgent(strategy, withCounts, { tags: ticket.tags ?? [], channel: ticket.channel });
}

export function validateRoutingCondition(condition: string): void {
  try { validateCondition(condition); }
  catch (err) { throw unprocessable(`Regra inválida: ${err instanceof Error ? err.message : String(err)}`); }
}

/* --------------------------------------------------------------- workflows */
export async function runWorkflow(companyId: string, actor: string, workflowId: string, payload: Record<string, unknown>) {
  const [wf] = await db.select().from(cxWorkflows)
    .where(and(eq(cxWorkflows.id, workflowId), eq(cxWorkflows.companyId, companyId))).limit(1);
  if (!wf) throw notFound("Workflow");
  const definition = (wf.definition ?? {}) as { steps?: Array<Record<string, unknown>>; retries?: number };
  const steps = definition.steps ?? [];
  const maxAttempts = definition.retries ?? 3;
  const [run] = await db.insert(cxWorkflowRuns).values({
    companyId, workflowId, status: "running", payload, attempts: 1, logs: [],
  }).returning();
  const logs: Array<Record<string, unknown>> = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      logs.push({ attempt, event: "start" });
      for (const step of steps) {
        const action = String(step.action ?? "noop");
        if (action === "fail_always") throw new Error(String(step.error ?? "forced fail"));
        logs.push({ attempt, step });
        if (action === "notify") await emitEvent(companyId, actor, "workflow.notify", { workflow_id: workflowId, step });
        if (action === "set_status" && typeof payload.ticket_id === "string") {
          await db.update(cxTickets).set({ status: String(step.value ?? "open") as CxTicketRow["status"], updatedAt: new Date() })
            .where(eq(cxTickets.id, payload.ticket_id));
        }
        if (action === "webhook" && typeof step.url === "string") {
          await emitEvent(companyId, actor, "webhook.call", { url: step.url, workflow_id: workflowId });
        }
      }
      await db.update(cxWorkflowRuns).set({ status: "completed", attempts: attempt, logs }).where(eq(cxWorkflowRuns.id, run.id));
      return { ...run, status: "completed", attempts: attempt, logs };
    } catch (err) {
      logs.push({ attempt, error: err instanceof Error ? err.message : String(err) });
      if (attempt >= maxAttempts) {
        await db.update(cxWorkflowRuns).set({ status: "dead_letter", attempts: attempt, logs }).where(eq(cxWorkflowRuns.id, run.id));
        await emitEvent(companyId, actor, "workflow.dead_letter", { workflow_id: workflowId, run_id: run.id });
        return { ...run, status: "dead_letter", attempts: attempt, logs };
      }
    }
  }
  return { ...run, logs };
}

/* --------------------------------------------------------------------- KB */
export async function searchArticles(companyId: string, q: string, limit = 10) {
  const arts = await db.select().from(cxArticles)
    .where(and(eq(cxArticles.companyId, companyId), eq(cxArticles.status, "published")));
  const qv = embed(q);
  return arts
    .map((a) => ({ article: a, score: hybridScore(q, qv, a.title, a.body, a.embedding ?? undefined) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function suggestedArticles(companyId: string, ticket: CxTicketRow, limit = 5) {
  const q = `${ticket.subject} ${ticket.description}`;
  const ranked = await searchArticles(companyId, q, Math.max(limit * 4, 20));
  return ranked
    .map(({ article, score }) => {
      const total = article.helpful + article.notHelpful;
      const boosted = total ? score * (0.8 + 0.4 * (article.helpful / total)) : score;
      return { article, score: boosted };
    })
    .slice(0, limit);
}

export function articleToApi(a: typeof cxArticles.$inferSelect) {
  return {
    id: a.id, company_id: a.companyId, niche_id: a.nicheId, title: a.title, body: a.body,
    category_id: a.categoryId, tags: a.tags, language: a.language, status: a.status,
    version: a.version, visibility: a.visibility, views: a.views, helpful: a.helpful,
    not_helpful: a.notHelpful, publish_at: a.publishAt, created_at: a.createdAt, updated_at: a.updatedAt,
  };
}

/* --------------------------------------------------------------------- bot */
export interface BotAnswer {
  answer: string | null; confidence: number; source: { type: string; id: string; title?: string } | null; contained: boolean;
}

export async function answerWithRag(companyId: string, message: string, minConfidence: number): Promise<BotAnswer> {
  const redacted = redactPii(message);
  const qv = embed(redacted);
  let best: string | null = null;
  let bestScore = 0;
  let source: BotAnswer["source"] = null;
  const faqs = await db.select().from(cxFaqEntries).where(eq(cxFaqEntries.companyId, companyId));
  for (const f of faqs) {
    const s = 0.6 * cosine(qv, embed(`${f.question} ${(f.variations ?? []).join(" ")}`)) + 0.4 * bm25Like(redacted, f.question);
    if (s > bestScore) { bestScore = s; best = f.answer; source = { type: "faq", id: f.id }; }
  }
  const hits = await searchArticles(companyId, redacted, 5);
  if (hits.length && hits[0].score > bestScore) {
    bestScore = hits[0].score; best = hits[0].article.body.slice(0, 800);
    source = { type: "article", id: hits[0].article.id, title: hits[0].article.title };
  }
  const contained = best !== null && bestScore >= minConfidence;
  return { answer: contained ? best : null, confidence: Math.round(bestScore * 10000) / 10000, source, contained };
}

/* --------------------------------------------------------------- segmentos */
export async function evaluateSegmentDb(companyId: string, segment: typeof cxSegments.$inferSelect): Promise<string[]> {
  const allLeads = await db.select().from(leads).where(eq(leads.companyId, companyId));
  const members: string[] = [];
  for (const lead of allLeads) {
    const open = await db.select({ id: cxTickets.id }).from(cxTickets)
      .where(and(eq(cxTickets.companyId, companyId), eq(cxTickets.leadId, lead.id)));
    const openCount = open.length;
    const ctx = leadCtx(lead, openCount) as unknown as Record<string, unknown>;
    if (evalSegment((segment.definition ?? {}) as SegmentDefinition, ctx)) members.push(lead.id);
  }
  await db.update(cxSegments).set({ memberIds: members, memberCount: members.length, updatedAt: new Date() })
    .where(eq(cxSegments.id, segment.id));
  return members;
}

/* ---------------------------------------------------------------- jornadas */
export async function runJourneyEnrollment(companyId: string, actor: string, enrollmentId: string) {
  const [en] = await db.select().from(cxJourneyEnrollments)
    .where(and(eq(cxJourneyEnrollments.id, enrollmentId), eq(cxJourneyEnrollments.companyId, companyId))).limit(1);
  if (!en) throw notFound("Inscrição na jornada");
  const [journey] = await db.select().from(cxJourneys).where(eq(cxJourneys.id, en.journeyId)).limit(1);
  if (!journey) throw notFound("Jornada");
  const [lead] = await db.select().from(leads).where(eq(leads.id, en.leadId)).limit(1);
  const definition = (journey.definition ?? {}) as { steps?: Array<Record<string, unknown>> };
  const steps = definition.steps ?? [];
  const executions: Array<Record<string, unknown>> = [...((en.executions ?? []) as Array<Record<string, unknown>>)];
  const optedOut = isLeadSuppressed(lead?.metadata);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const type = String(step.type ?? "email");
    if (type === "email") {
      if (!lead?.email || optedOut) {
        executions.push({ step: i, type, skipped: true, reason: optedOut ? "opted_out" : "no_email" });
        continue;
      }
      const subject = String(step.subject ?? "Novidade");
      const body = renderLeadTemplate(String(step.body ?? ""), lead);
      const result = await sendCampaignMessage({ channel: "email", recipient: lead.email, subject, body });
      await db.insert(cxEmailEvents).values({
        companyId, leadId: lead.id, type: result.ok ? "delivered" : "bounce",
        meta: { journey_id: journey.id, provider: result.provider, simulated: result.simulated ?? false },
      });
      executions.push({ step: i, type, provider: result.provider, simulated: result.simulated ?? false, ok: result.ok });
    } else if (type === "split_ab") {
      executions.push({ step: i, type, branch: "A" });
    } else {
      executions.push({ step: i, type });
    }
  }
  const [updated] = await db.update(cxJourneyEnrollments)
    .set({ executions, status: "completed", currentStep: steps.length })
    .where(eq(cxJourneyEnrollments.id, enrollmentId)).returning();
  await emitEvent(companyId, actor, "journey.completed", { journey_id: journey.id, enrollment_id: enrollmentId });
  return updated;
}

export function isLeadSuppressed(metadata: unknown): boolean {
  const m = (metadata ?? {}) as Record<string, unknown>;
  return m.optout_email === true || m.optout === true || m.suppressed === true || m.email_opt_out === true;
}

export function renderLeadTemplate(body: string, lead: typeof leads.$inferSelect): string {
  const first = (lead.name || "").split(" ")[0] ?? "";
  return (body || "")
    .split("{{contact.first_name}}").join(first)
    .split("{{primeiro_nome}}").join(first)
    .split("{{nome}}").join(lead.name ?? "")
    .split("{{email}}").join(lead.email ?? "");
}

/* ----------------------------------------------------------------- scoring */
export async function recomputeLeadScore(companyId: string, actor: string, leadId: string, events: Array<{ type: string }> = []) {
  const [lead] = await db.select().from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.companyId, companyId))).limit(1);
  if (!lead) throw notFound("Lead");
  const rules = await db.select().from(cxLeadScoringRules)
    .where(and(eq(cxLeadScoringRules.companyId, companyId), eq(cxLeadScoringRules.isActive, true)));
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  const attrs: Record<string, unknown> = { ...meta, status: lead.status, source: lead.source, score: lead.score };
  const score = scoreLead(attrs, rules.map((r) => ({ condition: r.condition ?? {}, points: r.points })), events)
    + events.reduce((acc, e) => acc + (BEHAVIOR_POINTS[e.type] ? 0 : 0), 0);
  const isMql = score >= MQL_THRESHOLD;
  await db.update(leads).set({ score, lastActivityAt: new Date() }).where(eq(leads.id, leadId));
  if (isMql) await emitEvent(companyId, actor, "lead.mql", { lead_id: leadId, score });
  return { lead_id: leadId, score, is_mql: isMql, threshold: MQL_THRESHOLD };
}

/* ------------------------------------------------------------- transcrições */
export interface TranscriptSegmentIn { speaker?: string; start?: number; end?: number; text?: string; confidence?: number }

export async function createTranscription(
  companyId: string, input: { ticketId?: string | null; leadId?: string | null; segments: TranscriptSegmentIn[]; consent: boolean },
) {
  if (!input.consent) throw unprocessable("Consentimento é obrigatório para gravar/transcrever.");
  const segments = (input.segments ?? []).map((s) => ({
    speaker: s.speaker ?? "unknown", start: s.start ?? 0, end: s.end ?? 0,
    text: redactPii(s.text ?? ""), confidence: s.confidence ?? 0.95,
  }));
  const full = segments.map((s) => s.text).join(" ");
  const [row] = await db.insert(cxTranscriptions).values({
    companyId, ticketId: input.ticketId ?? undefined, leadId: input.leadId ?? undefined,
    segments, summary: full.slice(0, 300), consent: true,
    entities: { length: full.length, mentions_email: /@/.test(full) },
  }).returning();
  return row;
}

/* ---------------------------------------------------------------- analytics */
export async function emailDashboard(companyId: string) {
  const events = await db.select().from(cxEmailEvents).where(eq(cxEmailEvents.companyId, companyId));
  const deliveries = await db.select().from(campaignDeliveries).limit(1); // existência apenas
  void deliveries;
  const allDeliveries = await db.select({ id: campaignDeliveries.id, status: campaignDeliveries.status })
    .from(campaignDeliveries)
    .innerJoin(campaigns, eq(campaignDeliveries.campaignId, campaigns.id))
    .where(eq(campaigns.companyId, companyId));
  const sent = allDeliveries.length;
  const cnt = (t: string) => events.filter((e) => e.type === t).length;
  const delivered = Math.max(1, cnt("delivered") || allDeliveries.filter((d) => d.status === "sent" || d.status === "simulated").length);
  const opens = cnt("open"), clicks = cnt("click");
  return {
    sent, delivered, open: opens, click: clicks,
    open_rate: Math.round((opens / delivered) * 10000) / 10000,
    click_rate: Math.round((clicks / delivered) * 10000) / 10000,
    ctor: opens ? Math.round((clicks / opens) * 10000) / 10000 : 0,
    bounce: cnt("bounce"), unsubscribe: cnt("unsubscribe"), complaint: cnt("complaint"),
  };
}

export async function supportDashboard(companyId: string) {
  const tickets = await db.select().from(cxTickets).where(eq(cxTickets.companyId, companyId));
  const byChannel: Record<string, number> = {};
  for (const t of tickets) byChannel[t.channel] = (byChannel[t.channel] ?? 0) + 1;
  const resolved = tickets.filter((t) => t.resolvedAt);
  const slaOk = resolved.filter((t) => t.resolutionDue && t.resolvedAt && t.resolvedAt <= t.resolutionDue).length;
  const csatVals = tickets.map((t) => t.csat).filter((v): v is number => v != null);
  const convs = await db.select().from(cxBotConversations).where(eq(cxBotConversations.companyId, companyId));
  return {
    total: tickets.length, volume_by_channel: byChannel,
    sla_compliance: resolved.length ? Math.round((slaOk / resolved.length) * 10000) / 10000 : 0,
    avg_csat: csatVals.length ? Math.round((csatVals.reduce((a, b) => a + b, 0) / csatVals.length) * 100) / 100 : 0,
    bot_containment: convs.length ? Math.round((convs.filter((c) => c.contained).length / convs.length) * 10000) / 10000 : 0,
    reopened: tickets.filter((t) => t.status === "new" && t.resolvedAt).length,
  };
}

export { cxBots, cxFaqEntries, cxArticles, cxArticleVersions, cxArticleFeedback, cxTicketArticleLinks };
export { companies, chatConversations };
export type { SegmentDefinition };
