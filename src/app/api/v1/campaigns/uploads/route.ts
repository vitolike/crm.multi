import { handleApiError, ok } from "@/lib/api-response";
import { authenticateEmailAccess } from "@/lib/email/service";
import { saveEmailImage } from "@/lib/email/storage";
import { maxEmailImageBytes, sniffEmailImage } from "@/lib/email/validators";
import { AppError, forbidden } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/campaigns/uploads (multipart/form-data, campo `file`)
 * Upload de imagem p/ blocos do editor: valida PNG/JPG/WebP pelos bytes e
 * teto configurável (EMAIL_UPLOAD_MAX_MB, padrão 5 MB); grava no storage
 * (local ou S3/R2) e devolve a URL pública p/ usar no <img> do e-mail.
 */
export async function POST(request: Request) {
  try {
    const access = await authenticateEmailAccess(request);
    if (!access.canWrite) throw forbidden("Apenas admin/operator podem enviar imagens.");

    const maxBody = maxEmailImageBytes() + 256 * 1024;
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > maxBody) {
      throw new AppError(413, "payload_too_large", `Arquivo maior que ${Math.round(maxEmailImageBytes() / 1024 / 1024)} MB.`);
    }

    const form = await request.formData().catch(() => null);
    if (!form) throw new AppError(422, "unprocessable_entity", "Envie multipart/form-data com o campo `file`.");
    const file = form.get("file");
    if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
      throw new AppError(422, "unprocessable_entity", "Nenhum arquivo recebido no campo `file`.");
    }

    const bytes = new Uint8Array(await (file as Blob).arrayBuffer());
    const sniff = sniffEmailImage(bytes);
    if (!sniff.ok) throw new AppError(sniff.status, sniff.status === 413 ? "payload_too_large" : "unprocessable_entity", sniff.message);

    const stored = await saveEmailImage(bytes, sniff.mime, sniff.ext);
    return ok(
      { url: stored.url, key: stored.key, mime: stored.mime, size_bytes: stored.sizeBytes },
      201,
      "Imagem enviada.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}
