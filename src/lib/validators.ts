import { z } from "zod";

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
    .regex(/^[a-z0-9_-]+$/, "key da etapa: minusculas, numeros, _ ou -"),
  label: z.string().trim().min(1).max(80),
  color: z.string().trim().max(20).optional(),
});

export const customFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*$/, "key do campo: comece com letra; a-z, 0-9, _"),
  label: z.string().trim().min(1).max(120),
  type: z.enum(["text", "number", "boolean", "date", "select"]),
  options: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  required: z.boolean().optional(),
});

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
    .refine((s) => s.length === 11, "CPF deve ter 11 digitos")
    .nullable()
    .optional(),
);

const emailLike = z.preprocess(
  emptyToNull,
  z.string().trim().toLowerCase().email("email invalido").max(254).nullable().optional(),
);

export const leadCreateSchema = z.object({
  company_id: z.string().uuid("company_id deve ser um UUID valido"),
  niche_id: z.string().uuid("niche_id deve ser um UUID valido"),
  name: z.string().trim().min(2, "nome e obrigatorio").max(200),
  document: optionalTrimmed,
  cpf: cpfLike,
  email: emailLike,
  phone: optionalTrimmed,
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

export const leadListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  company_id: z.string().uuid().optional(),
  niche_id: z.string().uuid().optional(),
  status: z.string().trim().max(60).optional(),
  source: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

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
