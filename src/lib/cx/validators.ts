import { z } from "zod";

export const prioritySchema = z.enum(["low", "normal", "high", "urgent"]);
export const ticketStatusSchema = z.enum(["new", "open", "pending", "resolved", "closed"]);

export const ticketCreateSchema = z.object({
  subject: z.string().min(1).max(500),
  description: z.string().max(20000).default(""),
  channel: z.string().min(1).max(50).default("web_form"),
  priority: prioritySchema.default("normal"),
  lead_id: z.string().uuid().optional().nullable(),
  conversation_id: z.string().uuid().optional().nullable(),
  niche_id: z.string().uuid().optional().nullable(),
  tags: z.array(z.string().max(80)).max(30).default([]),
  assignee_id: z.string().max(200).optional().nullable(),
  queue_id: z.string().max(200).optional().nullable(),
});

export const ticketPatchSchema = z.object({
  status: ticketStatusSchema.optional(),
  priority: prioritySchema.optional(),
  assignee_id: z.string().max(200).nullable().optional(),
  queue_id: z.string().max(200).nullable().optional(),
  tags: z.array(z.string().max(80)).max(30).optional(),
  subject: z.string().min(1).max(500).optional(),
});

export const messageCreateSchema = z.object({
  body: z.string().min(1).max(20000),
  author: z.string().max(200).default("agent"),
  is_internal: z.boolean().default(false),
  channel_message_id: z.string().max(500).default(""),
  attachments: z.array(z.unknown()).max(20).default([]),
});

export const ingestSchema = z.object({
  external_id: z.string().max(500).default(""),
  subject: z.string().max(500).default(""),
  body: z.string().max(20000).default(""),
  from_email: z.string().max(320).default(""),
  from_name: z.string().max(200).default(""),
  in_reply_to: z.string().max(500).default(""),
  lead_id: z.string().uuid().optional().nullable(),
});

export const articleCreateSchema = z.object({
  title: z.string().min(1).max(500),
  body: z.string().max(100000).default(""),
  category_id: z.string().uuid().optional().nullable(),
  niche_id: z.string().uuid().optional().nullable(),
  tags: z.array(z.string().max(80)).max(30).default([]),
  language: z.string().max(10).default("pt-BR"),
  visibility: z.enum(["public", "internal"]).default("public"),
});

export const articlePatchSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  body: z.string().max(100000).optional(),
  status: z.enum(["draft", "review", "published", "archived"]).optional(),
  tags: z.array(z.string().max(80)).max(30).optional(),
  visibility: z.enum(["public", "internal"]).optional(),
  language: z.string().max(10).optional(),
  category_id: z.string().uuid().nullable().optional(),
});

export const routingRuleSchema = z.object({
  name: z.string().min(1).max(200),
  condition: z.string().min(1).max(2000),
  actions: z.record(z.unknown()).default({}),
  priority: z.number().int().default(100),
});

export const workflowSchema = z.object({
  name: z.string().min(1).max(200),
  definition: z.record(z.unknown()),
});

export const approvalSchema = z.object({
  subject_type: z.string().min(1).max(100),
  subject_id: z.string().min(1).max(200),
  approvers: z.array(z.string().max(200)).min(1),
});

export const botSchema = z.object({
  name: z.string().min(1).max(200),
  system_prompt: z.string().max(5000).default(""),
  min_confidence: z.number().min(0).max(1).default(0.12),
});

export const faqSchema = z.object({
  question: z.string().min(1).max(500),
  answer: z.string().min(1).max(20000),
  article_id: z.string().uuid().optional().nullable(),
  variations: z.array(z.string().max(500)).max(20).default([]),
});

export const segmentDefinitionSchema: z.ZodType<unknown> = z.lazy(() =>
  z.object({
    op: z.enum(["AND", "OR", "NOT"]).optional(),
    conditions: z.array(z.union([
      z.object({
        field: z.string().min(1).max(200),
        operator: z.enum(["exists", "not_exists", "==", "!=", "contains", ">", "<", ">=", "<=", "in"]),
        value: z.unknown().optional(),
      }),
      segmentDefinitionSchema,
    ])).max(50),
  }),
);

export const segmentSchema = z.object({
  name: z.string().min(1).max(200),
  definition: segmentDefinitionSchema,
  is_dynamic: z.boolean().default(true),
  niche_id: z.string().uuid().optional().nullable(),
});

export const journeySchema = z.object({
  name: z.string().min(1).max(200),
  definition: z.record(z.unknown()),
  niche_id: z.string().uuid().optional().nullable(),
});

export type SegmentIn = z.infer<typeof segmentSchema>;

export const personalizeSchema = z.object({
  segment_id: z.string().uuid(),
  topic: z.string().max(500).default("novidades"),
  tone: z.string().max(100).default("profissional"),
});
