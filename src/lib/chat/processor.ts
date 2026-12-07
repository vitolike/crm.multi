import { and, asc, desc, eq, ilike, isNotNull, lte, or } from "drizzle-orm";
import { db } from "@/db/client";
import {
  chatBroadcasts,
  chatConversations,
  chatFlows,
  chatFlowSchedules,
  chatGrowthTriggers,
  chatMessages,
  chatSequenceEnrollments,
  chatSequences,
  companies,
  leads,
  type ChatBroadcastRow,
  type ChatChannel,
  type ChatConversationRow,
  type ConversationFlowState,
  type Lead,
} from "@/db/schema";
import { sdrReply } from "./ai";
import { sendOutgoing } from "./channels";
import {
  getContactTags,
  recordChatActivity,
  resolveChatContact,
  setContactField,
  touchContact,
} from "./contacts";
import { runFlowTurn } from "./engine";
import { nextSendForStep } from "./sequences-store";
import type { InboundResult, NormalizedInbound, OutboundMessage } from "./types";

const DEFAULT_GREETING = "Olá! 👋 Como posso ajudar você hoje?";

type Rec = Record<string, unknown>;

async function companySettings(companyId: string): Promise<Rec> {
  const [row] = await db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId)).limit(1);
  return (row?.settings ?? {}) as Rec;
}

async function fireCompanyWebhook(companyId: string, event: string, payload: unknown): Promise<void> {
  try {
    const settings = await companySettings(companyId);
    const url = typeof settings.chat_webhook_url === "string" ? settings.chat_webhook_url : "";
    if (!url) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CRM-Event": event },
      body: JSON.stringify({ event, ...(payload as Rec) }),
      signal: ctrl.signal,
    }).catch(() => undefined);
    clearTimeout(t);
  } catch {
    /* best effort */
  }
}

export async function resolveConversation(input: {
  companyId: string;
  channel: ChatChannel;
  channelUserId: string;
  leadId?: string | null;
  flowId?: string | null;
  mode?: string;
}): Promise<ChatConversationRow> {
  const now = new Date();
  const [conv] = await db
    .insert(chatConversations)
    .values({
      companyId: input.companyId,
      leadId: input.leadId ?? null,
      flowId: input.flowId ?? null,
      channel: input.channel,
      channelUserId: input.channelUserId,
      mode: input.mode ?? "flow",
      status: "open",
      lastMessageAt: now,
    })
    .onConflictDoUpdate({
      target: [chatConversations.companyId, chatConversations.channel, chatConversations.channelUserId],
      set: {
        lastMessageAt: now,
        updatedAt: now,
        ...(input.leadId ? { leadId: input.leadId } : {}),
      },
    })
    .returning();
  return conv!;
}

export async function saveChatMessage(input: {
  conversationId: string;
  role: string;
  content: string;
  channel?: string | null;
  channelMessageId?: string | null;
  meta?: Rec;
}): Promise<void> {
  await db.insert(chatMessages).values({
    conversationId: input.conversationId,
    role: input.role,
    content: input.content,
    channel: input.channel ?? null,
    channelMessageId: input.channelMessageId ?? null,
    meta: input.meta ?? {},
  });
  await db
    .update(chatConversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(chatConversations.id, input.conversationId));
}

async function persistAndSend(
  conversation: ChatConversationRow,
  contact: Lead | null,
  messages: OutboundMessage[],
  channel: ChatChannel,
): Promise<void> {
  for (const msg of messages) {
    const text = msg.text?.trim();
    if (!text && !msg.image_url) continue;
    await saveChatMessage({
      conversationId: conversation.id,
      role: "bot",
      content: text || "[mídia]",
      channel,
      meta: {
        ...(msg.image_url ? { image_url: msg.image_url } : {}),
        ...(msg.buttons?.length ? { buttons: msg.buttons } : {}),
        ...(msg.quick_replies?.length ? { quick_replies: msg.quick_replies } : {}),
      },
    });
    if (channel === "web") continue; // widget lê a resposta da requisição
    const recipientId =
      channel === "whatsapp" ? contact?.phone || conversation.channelUserId : conversation.channelUserId;
    await sendOutgoing(conversation.companyId, channel, recipientId, msg, {
      lastInteractionAt: contact?.lastInteractionAt ?? null,
      messageTag: msg.message_tag,
      phone: contact?.phone ?? null,
    }).catch(() => undefined);
  }
}

async function getFlowById(flowId: string) {
  const [flow] = await db.select().from(chatFlows).where(eq(chatFlows.id, flowId)).limit(1);
  return flow ?? null;
}

function prefillCollected(contact: Lead | null): Record<string, unknown> {
  if (!contact) return {};
  const out: Record<string, unknown> = {};
  if (contact.name && !contact.name.startsWith("Visitante")) out.name = contact.name;
  if (contact.email) out.email = contact.email;
  if (contact.phone) out.phone = contact.phone;
  const intent = (contact.metadata as Rec | undefined)?.intent;
  if (typeof intent === "string" && intent) out.intent = intent;
  return out;
}

async function evaluateGrowthTrigger(companyId: string, inbound: NormalizedInbound): Promise<string | null> {
  const triggers = await db
    .select()
    .from(chatGrowthTriggers)
    .where(and(eq(chatGrowthTriggers.companyId, companyId), eq(chatGrowthTriggers.enabled, true)))
    .orderBy(asc(chatGrowthTriggers.createdAt));
  const ordered = [...triggers.filter((t) => t.type !== "widget"), ...triggers.filter((t) => t.type === "widget")];
  const text = (inbound.text ?? "").toLowerCase();
  for (const trigger of ordered) {
    const config = (trigger.config ?? {}) as Rec;
    let match = false;
    if (trigger.type === "keyword") {
      const keywords = Array.isArray(config.keywords)
        ? (config.keywords as unknown[]).map(String)
        : config.keyword
          ? [String(config.keyword)]
          : [];
      match = keywords.some((k) => k && text.includes(k.toLowerCase()));
    } else if (trigger.type === "comment_dm") {
      const kw = typeof config.keyword === "string" ? config.keyword.toLowerCase() : "";
      match = inbound.eventType === "comment" && (!kw || text.includes(kw));
    } else if (trigger.type === "story_reply") {
      match = inbound.eventType === "story_reply";
    } else if (trigger.type === "ref_url") {
      const ref = typeof config.ref === "string" ? config.ref : "";
      match = !!ref && (inbound.ref === ref || inbound.postback === ref);
    } else if (trigger.type === "widget") {
      match = inbound.channel === "web";
    }
    if (match && trigger.flowId) {
      const flow = await getFlowById(trigger.flowId);
      if (flow && flow.isActive) return flow.id;
    }
  }
  return null;
}

async function welcomeFlowId(companyId: string): Promise<string | null> {
  const [flow] = await db
    .select({ id: chatFlows.id })
    .from(chatFlows)
    .where(
      and(
        eq(chatFlows.companyId, companyId),
        eq(chatFlows.isActive, true),
        eq(chatFlows.triggerType, "welcome"),
      ),
    )
    .orderBy(asc(chatFlows.createdAt))
    .limit(1);
  return flow?.id ?? null;
}

async function loadHistory(conversationId: string, limit = 20) {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, conversationId))
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit);
  return rows.reverse();
}

/** Processa uma mensagem/evento de entrada de qualquer canal. */
export async function handleInbound(
  companyId: string,
  inbound: NormalizedInbound,
  opts: { nicheId?: string | null; flowId?: string | null } = {},
): Promise<InboundResult> {
  let contact = await resolveChatContact({
    companyId,
    nicheId: opts.nicheId,
    channel: inbound.channel,
    channelUserId: inbound.channelUserId,
    profile: {
      name: inbound.senderName,
      language: inbound.language,
      timezone: inbound.timezone,
    },
  }).catch(() => null);

  const hadEmailOrPhone = Boolean(contact?.email || contact?.phone);

  let conversation = await resolveConversation({
    companyId,
    channel: inbound.channel,
    channelUserId: inbound.channelUserId,
    leadId: contact?.id ?? null,
    flowId: opts.flowId ?? null,
  });
  if (contact && conversation.leadId !== contact.id) {
    await db
      .update(chatConversations)
      .set({ leadId: contact.id })
      .where(eq(chatConversations.id, conversation.id));
    conversation = { ...conversation, leadId: contact.id };
  }

  const userText = inbound.postback ?? inbound.text ?? null;
  if (userText) {
    await saveChatMessage({
      conversationId: conversation.id,
      role: "user",
      content: userText,
      channel: inbound.channel,
      channelMessageId: inbound.externalMessageId ?? null,
      meta: { eventType: inbound.eventType, ...(inbound.ref ? { ref: inbound.ref } : {}) },
    });
  }
  if (contact) await touchContact(contact.id).catch(() => undefined);

  // Humano assumiu: bot fica quieto (mensagens continuam registradas p/ Inbox).
  if (conversation.botPaused || conversation.handoff) {
    return { conversationId: conversation.id, contactId: contact?.id ?? null, messages: [], leadCaptured: hadEmailOrPhone };
  }

  const settings = await companySettings(companyId).catch(() => ({} as Rec));
  const aiChat = (settings.ai_chat as Rec | undefined) ?? {};
  const hybridEnabled = aiChat.enabled === true;

  // 1) Gatilho de crescimento vence.
  const triggerFlowId = await evaluateGrowthTrigger(companyId, inbound).catch(() => null);
  // 2) Fluxo explícito (widget/start) ou fluxo em andamento.
  const state = (conversation.flowState ?? {}) as ConversationFlowState;
  const activeFlowId =
    triggerFlowId || opts.flowId || (state.completed ? null : conversation.flowId || state.flow_id || null);

  let messages: OutboundMessage[] = [];
  let newState: ConversationFlowState = state;
  let usedFlowId: string | null = activeFlowId;
  let capturedNow = false;

  if (activeFlowId) {
    const flow = await getFlowById(activeFlowId);
    if (flow) {
      const startingFresh = triggerFlowId === flow.id || opts.flowId === flow.id || state.completed === true;
      const turnState: ConversationFlowState = startingFresh
        ? {
            current_node: flow.definition?.start_node ?? "start",
            flow_id: flow.id,
            collected: prefillCollected(contact),
            retry_count: 0,
            completed: false,
          }
        : { ...state };
      const outcome = await runFlowTurn({
        companyId,
        flow,
        state: turnState,
        contact,
        channel: inbound.channel,
        userText: startingFresh ? null : userText,
      });
      messages = outcome.messages;
      newState = outcome.state;
      usedFlowId = flow.id;
      const finalContactId = outcome.contactId ?? contact?.id ?? null;
      if (finalContactId) {
        const [fresh] = await db.select().from(leads).where(eq(leads.id, finalContactId)).limit(1);
        if (fresh) contact = fresh;
      }
      if (outcome.scheduled) {
        await db.insert(chatFlowSchedules).values({
          companyId,
          conversationId: conversation.id,
          nextNode: outcome.scheduled.nextNode,
          resumeAt: outcome.scheduled.resumeAt,
          context: { flow_id: flow.id },
        });
      }
      const nowCaptured = Boolean(contact && (contact.email || contact.phone));
      capturedNow = nowCaptured && !hadEmailOrPhone;
    }
  }

  // 3) Sem fluxo roteado: IA híbrida (SDR) ou boas-vindas padrão.
  if (!activeFlowId) {
    if (hybridEnabled) {
      const history = await loadHistory(conversation.id, 20);
      const sdr = await sdrReply({
        companyId,
        history: history.map((m) => ({ role: m.role, content: m.content })),
        userText: userText ?? "",
        contactName: contact?.name ?? null,
      });
      messages = [{ text: sdr.reply }];
      let updated = contact;
      for (const [field, value] of Object.entries(sdr.captured)) {
        if (updated && value !== undefined && value !== null && value !== "") {
          updated = await setContactField(updated, field, value);
        }
      }
      contact = updated;
      capturedNow = Boolean(contact?.email || contact?.phone) && !hadEmailOrPhone;
      await db
        .update(chatConversations)
        .set({ mode: "hybrid" })
        .where(eq(chatConversations.id, conversation.id));
    } else {
      const welcomeId = await welcomeFlowId(companyId).catch(() => null);
      if (welcomeId) {
        const flow = await getFlowById(welcomeId);
        if (flow) {
          const outcome = await runFlowTurn({
            companyId,
            flow,
            state: {
              current_node: flow.definition?.start_node ?? "start",
              flow_id: flow.id,
              collected: prefillCollected(contact),
              retry_count: 0,
              completed: false,
            },
            contact,
            channel: inbound.channel,
            userText: null,
          });
          messages = outcome.messages;
          newState = outcome.state;
          usedFlowId = flow.id;
        }
      }
      if (!messages.length) {
        const greeting = typeof settings.greeting === "string" && settings.greeting.trim() ? settings.greeting : DEFAULT_GREETING;
        messages = [{ text: greeting }];
      }
    }
  }

  await persistAndSend(conversation, contact, messages, inbound.channel);

  await db
    .update(chatConversations)
    .set({
      flowState: newState,
      mode: conversation.mode === "hybrid" && !activeFlowId ? "hybrid" : conversation.mode,
      ...(usedFlowId ? { flowId: usedFlowId } : {}),
      ...(contact?.id ? { leadId: contact.id } : {}),
      lastMessageAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(chatConversations.id, conversation.id));

  if (capturedNow && contact) {
    await recordChatActivity(contact.id, "chat_lead_captured", "Lead capturado via chat", "E-mail/telefone coletados na conversa.", {
      channel: inbound.channel,
    }).catch(() => undefined);
    await fireCompanyWebhook(companyId, "lead.captured", {
      lead_id: contact.id,
      email: contact.email,
      phone: contact.phone,
      name: contact.name,
      channel: inbound.channel,
    });
  }

  return {
    conversationId: conversation.id,
    contactId: contact?.id ?? null,
    messages,
    leadCaptured: Boolean(contact?.email || contact?.phone),
  };
}

/** Retoma um fluxo agendado (no Delay) executando um turno sintético. */
export async function resumeScheduledFlow(scheduleId: string): Promise<boolean> {
  const [schedule] = await db.select().from(chatFlowSchedules).where(eq(chatFlowSchedules.id, scheduleId)).limit(1);
  if (!schedule?.conversationId) return false;
  const [conversation] = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, schedule.conversationId))
    .limit(1);
  if (!conversation) return false;
  const flowId = conversation.flowId ?? (schedule.context as Rec).flow_id;
  if (typeof flowId !== "string") return false;
  const flow = await getFlowById(flowId);
  if (!flow) return false;
  const contact = conversation.leadId
    ? ((await db.select().from(leads).where(eq(leads.id, conversation.leadId)).limit(1))[0] ?? null)
    : null;

  const state: ConversationFlowState = {
    ...((conversation.flowState ?? {}) as ConversationFlowState),
    current_node: schedule.nextNode,
    completed: false,
  };
  const outcome = await runFlowTurn({
    companyId: conversation.companyId,
    flow,
    state,
    contact,
    channel: conversation.channel as ChatChannel,
    userText: null,
  });
  await persistAndSend(conversation, contact, outcome.messages, conversation.channel as ChatChannel);
  await db
    .update(chatConversations)
    .set({
      flowState: outcome.state,
      flowId: flow.id,
      ...(outcome.contactId ? { leadId: outcome.contactId } : {}),
      lastMessageAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(chatConversations.id, conversation.id));
  if (outcome.scheduled) {
    await db.insert(chatFlowSchedules).values({
      companyId: conversation.companyId,
      conversationId: conversation.id,
      nextNode: outcome.scheduled.nextNode,
      resumeAt: outcome.scheduled.resumeAt,
      context: { flow_id: flow.id },
    });
  }
  await db.delete(chatFlowSchedules).where(eq(chatFlowSchedules.id, scheduleId));
  return true;
}

/* ------------------------------------------------------------------ */
/* Broadcasts                                                          */
/* ------------------------------------------------------------------ */

export async function resolveSegmentContacts(companyId: string, segment: Rec): Promise<Lead[]> {
  const conditions = [eq(leads.companyId, companyId)];
  if (typeof segment.status === "string" && segment.status) conditions.push(eq(leads.status, segment.status));
  if (typeof segment.source === "string" && segment.source) conditions.push(eq(leads.source, segment.source));
  if (typeof segment.channel === "string" && segment.channel) conditions.push(eq(leads.chatChannel, segment.channel));
  if (typeof segment.q === "string" && segment.q) {
    const q = `%${segment.q}%`;
    conditions.push(or(ilike(leads.name, q), ilike(leads.email, q), ilike(leads.phone, q))!);
  }
  const rows = await db.select().from(leads).where(and(...conditions)).limit(5000);

  let result = rows;
  const tags = Array.isArray(segment.tags) ? (segment.tags as unknown[]).map(String).filter(Boolean) : [];
  if (tags.length) {
    const mode = segment.tag_mode === "all" ? "all" : "any";
    const wanted = tags.map((t) => t.toLowerCase());
    result = result.filter((lead) => {
      const have = new Set(getContactTags(lead).map((t) => t.toLowerCase()));
      return mode === "all" ? wanted.every((t) => have.has(t)) : wanted.some((t) => have.has(t));
    });
  }
  if (segment.active_only === true) {
    const cutoff = Date.now() - 30 * 24 * 3600_000;
    result = result.filter((lead) => {
      const last = lead.lastInteractionAt ?? lead.lastActivityAt;
      return last ? new Date(last).getTime() >= cutoff : false;
    });
  }
  if (typeof segment.lead_ids === "string") {
    const ids = segment.lead_ids.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length) result = result.filter((l) => ids.includes(l.id));
  }
  return result;
}

/** Envia (ou simula) um broadcast p/ o segmento, respeitando a janela de 24h. */
export async function sendChatBroadcast(broadcast: ChatBroadcastRow): Promise<{ recipients: number; delivered: number; skipped: number }> {
  const contacts = await resolveSegmentContacts(broadcast.companyId, (broadcast.segment ?? {}) as Rec);
  const channels = (broadcast.channels ?? []) as string[];
  const message = (broadcast.message ?? {}) as { text: string; image_url?: string; buttons?: OutboundMessage["buttons"]; quick_replies?: string[]; message_tag?: string };
  let delivered = 0;
  let skipped = 0;
  let processed = 0;

  for (const contact of contacts) {
    const contactChannel = (contact.chatChannel || "web") as ChatChannel;
    if (channels.length && !channels.includes(contactChannel)) continue;
    if (!contact.channelUserId && contactChannel !== "web") {
      skipped++;
      continue;
    }
    processed++;
    if (contactChannel === "web") {
      skipped++;
      continue;
    }
    const recipient = contactChannel === "whatsapp" ? contact.phone || contact.channelUserId! : contact.channelUserId!;
    const res = await sendOutgoing(broadcast.companyId, contactChannel, recipient, message, {
      lastInteractionAt: contact.lastInteractionAt ?? null,
      messageTag: message.message_tag,
      phone: contact.phone,
    });
    if (res.ok) delivered++;
    else skipped++;
  }

  await db
    .update(chatBroadcasts)
    .set({
      status: "sent",
      sentAt: new Date(),
      recipientCount: processed,
      deliveredCount: delivered,
      updatedAt: new Date(),
    })
    .where(eq(chatBroadcasts.id, broadcast.id));
  return { recipients: processed, delivered, skipped };
}

/* ------------------------------------------------------------------ */
/* Processamento periódico (cron)                                      */
/* ------------------------------------------------------------------ */

export async function processDueChatJobs(limit = 50) {
  const now = new Date();
  let schedules = 0;
  let sequences = 0;
  let broadcasts = 0;

  const dueSchedules = await db
    .select()
    .from(chatFlowSchedules)
    .where(lte(chatFlowSchedules.resumeAt, now))
    .orderBy(asc(chatFlowSchedules.resumeAt))
    .limit(limit);
  for (const s of dueSchedules) {
    try {
      if (await resumeScheduledFlow(s.id)) schedules++;
    } catch {
      await db.delete(chatFlowSchedules).where(eq(chatFlowSchedules.id, s.id)).catch(() => undefined);
    }
  }

  const dueEnrollments = await db
    .select()
    .from(chatSequenceEnrollments)
    .where(and(eq(chatSequenceEnrollments.status, "active"), isNotNull(chatSequenceEnrollments.nextSendAt), lte(chatSequenceEnrollments.nextSendAt, now)))
    .orderBy(asc(chatSequenceEnrollments.nextSendAt))
    .limit(limit);
  for (const enrollment of dueEnrollments) {
    try {
      const [seq] = await db.select().from(chatSequences).where(eq(chatSequences.id, enrollment.sequenceId)).limit(1);
      if (!seq) continue;
      const steps = seq.steps ?? [];
      const step = steps[enrollment.currentStep];
      const [contact] = await db.select().from(leads).where(eq(leads.id, enrollment.leadId)).limit(1);
      if (!contact) continue;
      if (step) {
        const channel = (contact.chatChannel || "web") as ChatChannel;
        const [conversation] = await db
          .select()
          .from(chatConversations)
          .where(and(eq(chatConversations.companyId, enrollment.companyId), eq(chatConversations.leadId, contact.id)))
          .orderBy(desc(chatConversations.lastMessageAt))
          .limit(1);
        const msg: OutboundMessage = {
          text: step.message.text,
          ...(step.message.image_url ? { image_url: step.message.image_url } : {}),
          ...(step.message.buttons?.length ? { buttons: step.message.buttons } : {}),
          ...(step.message.quick_replies?.length ? { quick_replies: step.message.quick_replies } : {}),
        };
        if (conversation) {
          await persistAndSend(conversation, contact, [msg], channel);
        } else if (channel !== "web" && contact.channelUserId) {
          await sendOutgoing(enrollment.companyId, channel, channel === "whatsapp" ? contact.phone || contact.channelUserId : contact.channelUserId, msg, {
            lastInteractionAt: contact.lastInteractionAt ?? null,
            phone: contact.phone,
          }).catch(() => undefined);
        }
      }
      const nextStep = steps[enrollment.currentStep + 1];
      await db
        .update(chatSequenceEnrollments)
        .set({
          currentStep: enrollment.currentStep + 1,
          status: nextStep ? "active" : "completed",
          nextSendAt: nextStep ? nextSendForStep(nextStep, new Date()) : null,
          updatedAt: new Date(),
        })
        .where(eq(chatSequenceEnrollments.id, enrollment.id));
      sequences++;
    } catch {
      /* continua com os demais */
    }
  }

  const dueBroadcasts = await db
    .select()
    .from(chatBroadcasts)
    .where(and(eq(chatBroadcasts.status, "scheduled"), isNotNull(chatBroadcasts.scheduledAt), lte(chatBroadcasts.scheduledAt, now)))
    .orderBy(asc(chatBroadcasts.scheduledAt))
    .limit(limit);
  for (const b of dueBroadcasts) {
    try {
      await sendChatBroadcast(b);
      broadcasts++;
    } catch {
      await db.update(chatBroadcasts).set({ status: "failed", updatedAt: new Date() }).where(eq(chatBroadcasts.id, b.id)).catch(() => undefined);
    }
  }

  return { schedules, sequences, broadcasts };
}
