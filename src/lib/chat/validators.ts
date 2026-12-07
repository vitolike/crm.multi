import { z } from "zod";

const uuidLike = z.string().min(1);

export const flowDefinitionSchema = z
  .record(z.any())
  .refine((v) => typeof v.start_node === "string" && v.nodes && typeof v.nodes === "object", {
    message: "definition precisa de start_node e nodes.",
  });

export const flowCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  niche_id: uuidLike.optional().nullable(),
  definition: flowDefinitionSchema.optional(),
  trigger_type: z.string().max(40).optional(),
  trigger_config: z.record(z.any()).optional(),
  is_active: z.boolean().optional(),
});

export const flowUpdateSchema = flowCreateSchema.partial();

export const triggerTypeSchema = z.enum(["comment_dm", "story_reply", "keyword", "ref_url", "widget"]);

export const triggerCreateSchema = z.object({
  type: triggerTypeSchema,
  name: z.string().trim().max(200).optional(),
  channel: z.string().max(40).optional(),
  flow_id: uuidLike.optional().nullable(),
  config: z.record(z.any()).optional(),
  enabled: z.boolean().optional(),
});

export const knowledgeCreateSchema = z
  .object({
    title: z.string().trim().max(300).optional(),
    source_type: z.enum(["url", "text"]),
    url: z.string().trim().max(2000).optional(),
    content: z.string().max(500_000).optional(),
  })
  .refine((v) => v.source_type === "url" ? !!v.url : !!v.content?.trim(), {
    message: "Informe url (fonte url) ou content (fonte text).",
  });

const outboundMessageSchema = z.object({
  text: z.string().max(10000),
  image_url: z.string().max(4000).optional(),
  buttons: z.array(z.object({ label: z.string().max(60), url: z.string().max(2000).optional(), postback: z.string().max(1000).optional() })).max(13).optional(),
  quick_replies: z.array(z.string().max(80)).max(13).optional(),
  message_tag: z.string().max(80).optional(),
});

export const broadcastCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  message: outboundMessageSchema,
  channels: z.array(z.string().max(40)).min(1),
  segment: z.record(z.any()).optional(),
  scheduled_at: z.string().datetime().optional().nullable(),
  send_now: z.boolean().optional(),
});

export const sequenceStepSchema = z.object({
  delay_hours: z.number().min(0).max(24 * 90),
  message: outboundMessageSchema,
});

export const sequenceCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  steps: z.array(sequenceStepSchema).min(1).max(50),
  is_active: z.boolean().optional(),
});

export const aiGenerateSchema = z.object({
  business: z.string().max(500).optional().default(""),
  goal: z.string().max(200).optional().default(""),
  channel: z.string().max(40).optional().default("web"),
});

export const inboxReplySchema = z.object({
  content: z.string().trim().min(1).max(10000),
});

export const assignSchema = z.object({
  assigned_to: z.string().trim().max(200).nullable(),
});

export const channelConnectSchema = z.object({
  channel: z.enum(["web", "whatsapp", "instagram", "messenger", "telegram", "tiktok"]),
  external_id: z.string().trim().max(200).optional(),
  access_token: z.string().trim().max(4000).optional(),
  webhook_secret: z.string().trim().max(400).optional(),
  config: z.record(z.any()).optional(),
});

export const widgetMessageSchema = z.object({
  message: z.string().max(5000).optional().default(""),
  user_id: z.string().trim().max(200).optional(),
  ref: z.string().trim().max(200).optional(),
});

export const tagAutomationSchema = z.object({
  tag_name: z.string().trim().min(1).max(120),
  action_type: z.enum(["webhook", "notify", "sequence", "flow"]),
  action_payload: z.record(z.any()).optional(),
  enabled: z.boolean().optional(),
});
