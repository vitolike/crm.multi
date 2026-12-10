import { z } from "zod";
import { emailDocumentSchema } from "./email/validators";
import { isSemver, validateIconValue } from "./admin-apps-domain";
import { isValidCpf } from "./format";
import { normalizePhoneToE164 } from "./leads-io";

/* --------------------------------------------------------------- helpers */

const emptyToNull = (v: unknown) =>
  v === "" || v === undefined ? null : v;

const optionalTrimmed = z.preprocess(
  emptyToNull,
  z.string().trim().max(255).nullable().optional(),
);

export const slugify = (input: string): string =>
  input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug deve ser kebab-case (a-z, 0-9, hifens)");

/* ---------------------------------------------------------------- niches */

export const stageSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_-]+$/, "Chave da etapa: use só minúsculas, números, _ ou -."),
  label: z.string().trim().min(1, "Informe o rótulo da etapa.").max(80),
  color: z.string().trim().max(20).optional(),
});

export const fieldValidationRulesSchema = z
  .object({
    min: z.number().optional(),
    max: z.number().optional(),
    min_length: z.number().int().min(0).max(10000).optional(),
    max_length: z.number().int().min(0).max(100000).optional(),
    regex: z.string().trim().max(500).optional(),
    mask: z.string().trim().max(80).optional(),
  })
  .passthrough();

export const leadFieldTypeSchema = z.enum([
  "text",
  "email",
  "phone",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "textarea",
  "url",
  // legado (niches.custom_fields antigo)
  "boolean",
]);

export const fieldOptionSchema = z.union([
  z.string().trim().min(1).max(80),
  z.object({ value: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120) }),
]);

export const customFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*$/, "Chave do campo: comece com letra; só minúsculas, números e _."),
  label: z.string().trim().min(1, "Informe o rótulo do campo.").max(120),
  type: leadFieldTypeSchema,
  options: z.array(fieldOptionSchema).max(200).optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  default_value: z.string().trim().max(500).nullable().optional(),
  validation_rules: fieldValidationRulesSchema.optional(),
  order: z.number().int().optional(),
  show_in_list: z.boolean().optional(),
  filterable: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

/** Criacao de campo dinamico (tabela lead_fields). key pode vir vazia (gerada do label). */
export const leadFieldCreateSchema = z.object({
  niche_id: z.string().uuid("Selecione o nicho."),
  company_id: z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    z.string().uuid().nullable().optional(),
  ),
  key: z
    .string()
    .trim()
    .max(80)
    .regex(/^([a-z][a-z0-9_]*)?$/, "key do campo: comece com letra; a-z, 0-9, _")
    .optional(),
  label: z.string().trim().min(1, "Informe o rotulo do campo.").max(120),
  type: leadFieldTypeSchema.default("text"),
  required: z.boolean().optional().default(false),
  unique: z.boolean().optional().default(false),
  default_value: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().trim().max(500).nullable().optional(),
  ),
  options: z.array(fieldOptionSchema).max(200).optional().default([]),
  validation_rules: fieldValidationRulesSchema.optional().default({}),
  order: z.coerce.number().int().min(0).max(100000).optional(),
  show_in_list: z.boolean().optional().default(false),
  filterable: z.boolean().optional().default(false),
});

export const leadFieldPatchSchema = leadFieldCreateSchema
  .omit({ niche_id: true, company_id: true })
  .partial()
  .extend({
    is_active: z.boolean().optional(),
  });

export type LeadFieldCreateInput = z.infer<typeof leadFieldCreateSchema>;
export type LeadFieldPatchInput = z.infer<typeof leadFieldPatchSchema>;

export const nicheCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: slugSchema.optional(),
  description: optionalTrimmed,
  color: z.string().trim().max(20).optional(),
  stages: z.array(stageSchema).min(1).max(40).optional(),
  custom_fields: z.array(customFieldSchema).max(80).optional(),
  is_active: z.boolean().optional(),
});

export const nichePatchSchema = nicheCreateSchema.partial();

export type NicheCreateInput = z.infer<typeof nicheCreateSchema>;
export type NichePatchInput = z.infer<typeof nichePatchSchema>;

/* ------------------------------------------------------------- companies */

export const companyCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: slugSchema.optional(),
  legal_name: optionalTrimmed,
  domain: optionalTrimmed,
  status: z.enum(["active", "paused", "ended"]).optional(),
  niche_ids: z.array(z.string().uuid()).max(50).optional(),
});

export const companyPatchSchema = companyCreateSchema.partial();

export type CompanyCreateInput = z.infer<typeof companyCreateSchema>;
export type CompanyPatchInput = z.infer<typeof companyPatchSchema>;

/* ----------------------------------------------------------------- leads */

const cpfLike = z.preprocess(
  (v) => (v === "" || v === undefined ? null : String(v).replace(/\D/g, "")),
  z
    .string()
    .refine((s) => s.length === 11, "Informe um CPF válido com 11 dígitos (000.000.000-00).")
    .refine((s) => isValidCpf(s), "Este CPF não confere — verifique os dígitos e tente novamente.")
    .nullable()
    .optional(),
);

const emailLike = z.preprocess(
  emptyToNull,
  z.string().trim().toLowerCase().email("Informe um e-mail válido (ex.: nome@empresa.com).").max(254).nullable().optional(),
);

/** Telefone: normaliza para E.164 (+55...) na entrada; invalido = erro de validacao. */
export const phoneLike = z.preprocess(
  (v) => {
    if (v === "" || v === undefined || v === null) return null;
    return normalizePhoneToE164(v) ?? String(v).trim();
  },
  z
    .string()
    .trim()
    .max(32)
    .refine((s) => normalizePhoneToE164(s) !== null, "Informe um telefone válido com DDD (ex.: 11999990000 ou +5511999990000).")
    .nullable()
    .optional(),
);

export const leadCreateSchema = z.object({
  company_id: z.string().uuid("Selecione a empresa deste lead."),
  niche_id: z.string().uuid("Selecione o nicho deste lead."),
  name: z.string().trim().min(2, "Informe o nome completo (mínimo 2 caracteres).").max(200),
  document: optionalTrimmed,
  cpf: cpfLike,
  email: emailLike,
  phone: phoneLike,
  status: z.string().trim().max(60).optional(),
  source: z.string().trim().max(80).optional(),
  score: z.coerce.number().int().min(0).max(100).optional(),
  assigned_to: optionalTrimmed,
  notes: z.string().max(5000).nullable().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const leadPatchSchema = leadCreateSchema.partial().extend({
  company_id: z.string().uuid().optional(),
  niche_id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(200).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const leadBatchSchema = z.object({
  leads: z.array(leadCreateSchema).min(1).max(500),
});

export const leadSortSchema = z.enum([
  "created_at",
  "updated_at",
  "last_activity_at",
  "name",
  "email",
  "score",
  "status",
]);

export const leadListQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    company_id: z.string().uuid().optional(),
    niche_id: z.string().uuid().optional(),
    status: z.string().trim().max(60).optional(),
    source: z.string().trim().max(80).optional(),
    /** Filtro por tag (metadata.tags, case-insensitive). */
    tag: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    /** Alias de `limit` (mesma semantica; per_page tem precedencia). */
    per_page: z.coerce.number().int().min(1).max(200).optional(),
    sort: leadSortSchema.optional(),
    order: z.enum(["asc", "desc"]).optional(),
    created_from: z.string().trim().max(40).optional(),
    created_to: z.string().trim().max(40).optional(),
    /** Cursor opaco (base64url) para volumes grandes — modo cursor ignora page. */
    cursor: z.string().trim().max(500).optional(),
  })
  .transform((d) => ({
    ...d,
    limit: d.per_page ?? d.limit ?? 50,
    sort: d.sort ?? "created_at",
  }));

export type LeadCreateInput = z.infer<typeof leadCreateSchema>;
export type LeadPatchInput = z.infer<typeof leadPatchSchema>;
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;

/* ------------------------------------------------------- login / usuarios */

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido").max(254),
  password: z.string().min(1, "Informe a senha").max(200),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Nome muito curto").max(160),
});

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, "Informe a senha atual"),
    new_password: z.string().min(8, "A nova senha precisa de ao menos 8 caracteres").max(200),
    confirm_password: z.string().min(1, "Confirme a nova senha"),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: "A confirmação não confere com a nova senha.",
    path: ["confirm_password"],
  });

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Nome muito curto").max(160),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido").max(254),
  password: z.string().min(8, "A senha precisa de ao menos 8 caracteres").max(200),
  role: z.enum(["admin", "operator", "viewer"]),
  company_id: z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    z.string().uuid().nullable().optional(),
  ),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

/* --------------------------------------------------------------- campanhas */

export const campaignChannelSchema = z.enum(["whatsapp", "email", "sms", "telegram", "voice"]);

export const campaignTemplateSchema = z.object({
  subject: z.preprocess(emptyToNull, z.string().trim().max(200).nullable().optional()),
  body: z.string().trim().min(1, "mensagem obrigatoria").max(10000),
  // Editor visual de e-mail (lib/email): HTML compilado + documento de blocos.
  html: z.preprocess(emptyToNull, z.string().max(500_000).nullable().optional()),
  blocks: emailDocumentSchema.nullable().optional(),
  preheader: z.preprocess(emptyToNull, z.string().trim().max(300).nullable().optional()),
});

export const campaignAudienceSchema = z.object({
  status: z.preprocess(emptyToNull, z.string().trim().max(60).nullable().optional()),
  source: z.preprocess(emptyToNull, z.string().trim().max(80).nullable().optional()),
  q: z.preprocess(emptyToNull, z.string().trim().max(200).nullable().optional()),
  min_score: z.coerce.number().int().min(0).max(100).nullable().optional(),
  lead_ids: z.array(z.string().uuid()).max(5000).nullable().optional(),
});

const nullableUuid = z.preprocess(
  (v) => (v === "" || v === undefined ? null : v),
  z.string().uuid().nullable().optional(),
);

const templatesCoverChannels = (d: { channels?: string[]; templates?: Record<string, unknown> }) => {
  if (!d.channels?.length) return true;
  const templates = d.templates ?? {};
  return d.channels.every((ch) => {
    const tpl = templates[ch] as { body?: string } | undefined;
    return Boolean(tpl?.body?.trim());
  });
};

/** Objeto base (sem o refine) — permite .pick() para validar etapa a etapa no wizard. */
export const campaignBaseSchema = z.object({
    company_id: z.string().uuid("Selecione a empresa desta campanha."),
    niche_id: nullableUuid,
    name: z.string().trim().min(2, "Informe o nome da campanha (mínimo 2 caracteres).").max(160),
    description: optionalTrimmed,
    channels: z.array(campaignChannelSchema).min(1, "selecione ao menos um canal").max(4),
    templates: z
      .object({
        whatsapp: campaignTemplateSchema.optional(),
        email: campaignTemplateSchema.optional(),
        sms: campaignTemplateSchema.optional(),
        telegram: campaignTemplateSchema.optional(),
      })
      .partial()
      .default({}),
    audience: campaignAudienceSchema.optional().default({}),
    scheduled_at: z.preprocess(
      emptyToNull,
      z.string().datetime({ offset: true }).nullable().optional(),
    ),
    settings: z.record(z.unknown()).optional(),
});

export const campaignCreateSchema = campaignBaseSchema.refine(templatesCoverChannels, {
  message: "cada canal selecionado precisa de uma mensagem (templates.<canal>.body)",
  path: ["templates"],
});

export const campaignPatchSchema = z
  .object({
    company_id: z.string().uuid().optional(),
    niche_id: nullableUuid,
    name: z.string().trim().min(2).max(160).optional(),
    description: optionalTrimmed,
    channels: z.array(campaignChannelSchema).min(1).max(4).optional(),
    templates: z
      .object({
        whatsapp: campaignTemplateSchema.optional(),
        email: campaignTemplateSchema.optional(),
        sms: campaignTemplateSchema.optional(),
        telegram: campaignTemplateSchema.optional(),
      })
      .partial()
      .optional(),
    audience: campaignAudienceSchema.optional(),
    scheduled_at: z.preprocess(
      emptyToNull,
      z.string().datetime({ offset: true }).nullable().optional(),
    ),
    settings: z.record(z.unknown()).optional(),
  })
  .refine((d) => templatesCoverChannels(d as { channels?: string[]; templates?: Record<string, unknown> }), {
    message: "cada canal selecionado precisa de uma mensagem (templates.<canal>.body)",
    path: ["templates"],
  });

export type CampaignCreateInput = z.infer<typeof campaignCreateSchema>;
export type CampaignPatchInput = z.infer<typeof campaignPatchSchema>;

export const campaignListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  company_id: z.string().uuid().optional(),
  niche_id: z.string().uuid().optional(),
  status: z.enum(["draft", "scheduled", "sending", "paused", "completed", "failed", "cancelled"]).optional(),
  channel: campaignChannelSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type CampaignListQuery = z.infer<typeof campaignListQuerySchema>;

export const campaignSendSchema = z.object({
  /** Quantas entregas pendentes processar nesta chamada (defina rotacao via cron/dispatch). */
  limit: z.coerce.number().int().min(1).max(1000).optional().default(200),
});

export type CampaignSendInput = z.infer<typeof campaignSendSchema>;

export const deliveryListQuerySchema = z.object({
  channel: campaignChannelSchema.optional(),
  status: z.enum(["pending", "sent", "simulated", "failed", "skipped"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;

/** Publicação em rede social (/api/v1/social/publish) — um provedor por chamada. */
export const socialPublishSchema = z.object({
  company_id: z.string().uuid(),
  provider: z.enum(["facebook", "instagram", "tiktok", "twitter-x"]),
  text: z.string().trim().min(1).max(2200),
  media_url: z.string().trim().url().max(2048).optional(),
  video_url: z.string().trim().url().max(2048).optional(),
  link_url: z.string().trim().url().max(2048).optional(),
  privacy_level: z
    .enum(["SELF_ONLY", "PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR"])
    .optional(),
});

export type SocialPublishInput = z.infer<typeof socialPublishSchema>;

/* ------------------------------------------- applications (módulo admin) */

/** JSON livre (settings/metadata) com teto de tamanho serializado. */
const jsonRecordSchema = z
  .record(z.unknown())
  .refine(
    (v) => JSON.stringify(v).length <= 20_000,
    "Valor muito grande (máx. 20 mil caracteres serializados).",
  );

const iconUrlSchema = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .max(1_500_000)
    .refine(
      (v) => validateIconValue(v) === null,
      "Ícone inválido: informe uma URL de imagem (PNG/SVG/JPG/WebP) ou data URI base64 de até 512 KB.",
    )
    .nullable()
    .optional(),
);

const semverSchema = z
  .string()
  .trim()
  .min(5, "Informe uma versão semântica válida (ex.: 1.2.0).")
  .max(50)
  .refine(isSemver, "Informe uma versão semântica válida (ex.: 1.2.0).");

const applicationNameSchema = z
  .string()
  .trim()
  .min(3, "O nome precisa de ao menos 3 caracteres.")
  .max(100, "O nome pode ter no máximo 100 caracteres.");

const applicationDescriptionSchema = z.preprocess(
  emptyToNull,
  z.string().trim().max(500, "A descrição pode ter no máximo 500 caracteres.").nullable().optional(),
);

/** PUT /api/admin/apps/:id — edição completa + optimistic locking obrigatório. */
export const applicationUpdateSchema = z.object({
  name: applicationNameSchema,
  description: applicationDescriptionSchema,
  version: semverSchema,
  status: z.enum(["active", "inactive", "draft"]),
  icon_url: iconUrlSchema,
  settings: jsonRecordSchema.optional(),
  metadata: jsonRecordSchema.optional(),
  expected_updated_at: z
    .string()
    .datetime({ offset: true })
    .describe("updated_at visto na tela; diverge = conflito (409)"),
});

export type ApplicationUpdateInput = z.infer<typeof applicationUpdateSchema>;

/** POST /api/admin/apps — cadastro de nova aplicação (nasce com versão 1 + auditoria). */
export const applicationCreateSchema = z.object({
  name: applicationNameSchema,
  description: applicationDescriptionSchema,
  version: semverSchema,
  status: z.enum(["active", "inactive", "draft"]).optional().default("draft"),
  icon_url: iconUrlSchema,
  settings: jsonRecordSchema.optional(),
  metadata: jsonRecordSchema.optional(),
});

export type ApplicationCreateInput = z.infer<typeof applicationCreateSchema>;

/** PATCH /api/admin/apps/:id/status — ativa/desativa (ou volta a rascunho). */
export const applicationStatusSchema = z.object({
  status: z.enum(["active", "inactive", "draft"]),
  expected_updated_at: z.string().datetime({ offset: true }).optional(),
});

export type ApplicationStatusInput = z.infer<typeof applicationStatusSchema>;

/** POST /api/admin/apps/:id/rollback — exatamente um alvo (id ou número). */
export const applicationRollbackSchema = z
  .object({
    version_id: z.string().uuid("version_id deve ser um UUID válido.").optional(),
    version_number: z.number().int().positive().optional(),
    expected_updated_at: z.string().datetime({ offset: true }).optional(),
  })
  .refine((d) => Boolean(d.version_id) !== Boolean(d.version_number), {
    message: "Informe exatamente um alvo: version_id ou version_number.",
    path: ["version_id"],
  });

export type ApplicationRollbackInput = z.infer<typeof applicationRollbackSchema>;

/** GET /api/admin/apps?q=&status=&page=&limit= */
export const applicationListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(["active", "inactive", "draft"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;
