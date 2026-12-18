import { z } from "zod";

/* ---------------------------------------------------------- blocos (API) */

export const blockAlignSchema = z.enum(["left", "center", "right"]);
const colorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "Cor inválida (use #rrggbb).").max(9);
const httpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => /^(https?:\/\/|mailto:|tel:)/i.test(v), "URL deve começar com http(s)://, mailto: ou tel:.");
// src de imagem: URL absoluta, caminho do upload local (/uploads/...) ou data URI ja validado a montante.
const imageSrcSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) => v === "" || /^(https?:\/\/|\/)/i.test(v),
    "Imagem: informe uma URL http(s) ou faça upload do arquivo.",
  );

const baseBlock = { id: z.string().trim().min(1).max(80) };

export const emailBlockSchema = z.discriminatedUnion("type", [
  z.object({
    ...baseBlock,
    type: z.literal("heading"),
    text: z.string().trim().max(500).default(""),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    align: blockAlignSchema.default("left"),
    color: colorSchema.default("#111827"),
    fontSize: z.number().int().min(10).max(64).default(28),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("text"),
    text: z.string().max(20000).default(""),
    align: blockAlignSchema.default("left"),
    color: colorSchema.default("#374151"),
    fontSize: z.number().int().min(10).max(32).default(16),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("image"),
    src: imageSrcSchema.default(""),
    alt: z.string().trim().max(300).default(""),
    linkUrl: z.preprocess((v) => (v === "" || v === undefined ? undefined : v), httpUrlSchema.optional()),
    widthPct: z.number().int().min(10).max(100).default(100),
    align: blockAlignSchema.default("center"),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("button"),
    label: z.string().trim().min(1, "Texto do botão é obrigatório.").max(120),
    url: httpUrlSchema,
    align: blockAlignSchema.default("center"),
    backgroundColor: colorSchema.default("#2563eb"),
    textColor: colorSchema.default("#ffffff"),
    borderRadius: z.number().int().min(0).max(40).default(8),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("divider"),
    color: colorSchema.default("#e5e7eb"),
    thickness: z.number().int().min(1).max(12).default(1),
    widthPct: z.number().int().min(5).max(100).default(100),
    align: blockAlignSchema.default("center"),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("spacer"),
    height: z.number().int().min(4).max(200).default(24),
  }),
]);

export const emailDocumentSchema = z.object({
  version: z.literal(1),
  backgroundColor: colorSchema.default("#ffffff"),
  pageBackgroundColor: colorSchema.default("#f3f4f6"),
  blocks: z.array(emailBlockSchema).min(1, "O e-mail precisa de ao menos um bloco.").max(200),
});

export type EmailDocumentInput = z.infer<typeof emailDocumentSchema>;

/** Provedor de envio da campanha (credenciais vivem em /integrations). */
export const emailProviderSchema = z.enum(["resend", "smtp", "amazon-ses"]);

export const updateCampaignEmailSchema = z.object({
  document: emailDocumentSchema,
  subject: z.string().trim().min(1, "Assunto é obrigatório.").max(200),
  preheader: z.string().trim().max(300).nullable().optional(),
  from_name: z.string().trim().max(120).nullable().optional(),
  from_email: z
    .preprocess((v) => (v === "" || v === undefined ? undefined : v), z.string().trim().email("Remetente inválido.").max(254).optional()),
  reply_to: z
    .preprocess((v) => (v === "" || v === undefined ? undefined : v), z.string().trim().email("Responda-para inválido.").max(254).optional()),
  provider: emailProviderSchema.nullable().optional(),
});

export type UpdateCampaignEmailInput = z.infer<typeof updateCampaignEmailSchema>;

export const emailTestSendSchema = z.object({
  to: z.string().trim().toLowerCase().email("Informe um e-mail válido para o teste.").max(254),
  document: emailDocumentSchema.optional(),
  subject: z.string().trim().max(200).optional(),
});

export type EmailTestSendInput = z.infer<typeof emailTestSendSchema>;

/* ------------------------------------------------------- upload de imagens */

export const EMAIL_IMAGE_MIMES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;
export type EmailImageMime = keyof typeof EMAIL_IMAGE_MIMES;

export function maxEmailImageBytes(): number {
  // Na Vercel o corpo de serverless functions e limitado a ~4,5 MB pela
  // plataforma: o padrao cai para 4 MB la (erro amigavel da app em vez de
  // 413 opaco). Fora dela, 5 MB como antes. EMAIL_UPLOAD_MAX_MB sobrepoe.
  const fallback = process.env.VERCEL ? "4" : "5";
  const mb = Number(process.env.EMAIL_UPLOAD_MAX_MB ?? fallback);
  const safe = Number.isFinite(mb) && mb > 0 ? Math.min(mb, 25) : Number(fallback);
  return Math.floor(safe * 1024 * 1024);
}

export type EmailImageSniff =
  | { ok: true; mime: EmailImageMime; ext: string }
  | { ok: false; status: 413 | 422; message: string };

/** Valida pelos BYTES (nunca pelo Content-Type declarado): PNG, JPEG ou WebP. */
export function sniffEmailImage(bytes: Uint8Array): EmailImageSniff {
  const max = maxEmailImageBytes();
  if (bytes.length === 0) return { ok: false, status: 422, message: "Arquivo vazio." };
  if (bytes.length > max) {
    return {
      ok: false,
      status: 413,
      message: `Imagem maior que ${Math.round(max / 1024 / 1024)} MB (${Math.round(bytes.length / 1024 / 1024)} MB).`,
    };
  }
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (isPng) return { ok: true, mime: "image/png", ext: "png" };

  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (isJpeg) return { ok: true, mime: "image/jpeg", ext: "jpg" };

  const isWebp =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50; // WEBP
  if (isWebp) return { ok: true, mime: "image/webp", ext: "webp" };

  return {
    ok: false,
    status: 422,
    message: "Formato não suportado. Envie PNG, JPG ou WebP (a validação é pelo conteúdo do arquivo).",
  };
}
