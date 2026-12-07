import type {
  ChatBroadcastRow,
  ChatConversationRow,
  ChatFlowRow,
  ChatGrowthTriggerRow,
  ChatSequenceRow,
  Lead,
} from "@/db/schema";
import { getContactTags } from "./contacts";

/** Serializadores compartilhados das rotas de chat (route.ts só exporta handlers). */

export function flowToApi(f: ChatFlowRow) {
  return {
    id: f.id,
    company_id: f.companyId,
    niche_id: f.nicheId,
    name: f.name,
    description: f.description,
    definition: f.definition ?? { start_node: "start", nodes: {} },
    trigger_type: f.triggerType,
    trigger_config: f.triggerConfig ?? {},
    is_active: f.isActive,
    created_by: f.createdBy,
    created_at: f.createdAt,
    updated_at: f.updatedAt,
  };
}

export function broadcastToApi(b: ChatBroadcastRow) {
  return {
    id: b.id,
    company_id: b.companyId,
    name: b.name,
    message: b.message ?? {},
    channels: b.channels ?? [],
    segment: b.segment ?? {},
    status: b.status,
    scheduled_at: b.scheduledAt,
    sent_at: b.sentAt,
    recipient_count: b.recipientCount,
    delivered_count: b.deliveredCount,
    read_count: b.readCount,
    replied_count: b.repliedCount,
    created_at: b.createdAt,
    updated_at: b.updatedAt,
  };
}

export function triggerToApi(t: ChatGrowthTriggerRow) {
  return {
    id: t.id,
    company_id: t.companyId,
    type: t.type,
    name: t.name,
    channel: t.channel,
    enabled: t.enabled,
    flow_id: t.flowId,
    config: t.config ?? {},
    created_at: t.createdAt,
    updated_at: t.updatedAt,
  };
}

export function sequenceToApi(s: ChatSequenceRow) {
  return {
    id: s.id,
    company_id: s.companyId,
    name: s.name,
    description: s.description,
    steps: s.steps ?? [],
    is_active: s.isActive,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

export function conversationToApi(c: ChatConversationRow, lead: Lead | null, lastMessage?: string | null) {
  return {
    id: c.id,
    company_id: c.companyId,
    lead_id: c.leadId,
    flow_id: c.flowId,
    channel: c.channel,
    channel_user_id: c.channelUserId,
    mode: c.mode,
    status: c.status,
    priority: c.priority,
    assigned_to: c.assignedTo,
    bot_paused: c.botPaused,
    handoff: c.handoff,
    last_message_at: c.lastMessageAt,
    last_message: lastMessage ?? null,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
    contact: lead
      ? {
          id: lead.id,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          status: lead.status,
          source: lead.source,
          score: lead.score,
          tags: getContactTags(lead),
          custom_fields: lead.metadata ?? {},
          chat_channel: lead.chatChannel,
        }
      : null,
  };
}

export function chatContactToApi(lead: Lead) {
  const meta = (lead.metadata ?? {}) as Record<string, unknown>;
  const { tags: _tags, ...custom } = meta;
  void _tags;
  return {
    id: lead.id,
    company_id: lead.companyId,
    niche_id: lead.nicheId,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    intent: typeof meta.intent === "string" ? meta.intent : null,
    gender: typeof meta.gender === "string" ? meta.gender : null,
    timezone: typeof meta.timezone === "string" ? meta.timezone : null,
    language: typeof meta.language === "string" ? meta.language : null,
    status: lead.status,
    source: lead.source,
    score: lead.score,
    assigned_to: lead.assignedTo,
    tags: getContactTags(lead),
    custom_fields: custom,
    channel: lead.chatChannel,
    channel_user_id: lead.channelUserId,
    first_interaction_at: lead.firstInteractionAt,
    last_interaction_at: lead.lastInteractionAt,
    is_active: lead.lastInteractionAt ? Date.now() - new Date(lead.lastInteractionAt).getTime() <= 30 * 24 * 3600_000 : false,
    created_at: lead.createdAt,
    updated_at: lead.updatedAt,
  };
}
