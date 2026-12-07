import { handleApiError, ok } from "@/lib/api-response";
import { requireAdminApi } from "@/lib/admin-apps";
import {
  MAX_ICON_DATA_URI_BYTES,
  validateIconUploadBytes,
  validateIconValue,
} from "@/lib/admin-apps-domain";
import { AppError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Corpo multipart com folga sobre os 512 KB do arquivo (boundaries/cabeçalhos). */
const MAX_BODY_BYTES = MAX_ICON_DATA_URI_BYTES + 64 * 1024;

/**
 * POST /api/admin/apps/icon-upload (multipart/form-data, campo `file`)
 *
 * Recebe o upload binário do ícone, valida pelos bytes (assinatura PNG ou
 * SVG limpo, ≤512 KB) e devolve um data URI em `data.icon_url` — o mesmo
 * valor aceito no create/update, então o ícone passa a ser versionado e
 * auditado como qualquer outro campo. O upload sozinho não persiste nada:
 * quem persiste é o salvamento do formulário. Somente `admin`.
 */
export async function POST(request: Request) {
  try {
    await requireAdminApi(request);

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BODY_BYTES) {
      throw new AppError(413, "payload_too_large", "Arquivo maior que 512 KB.");
    }

    const form = await request.formData().catch(() => null);
    if (!form) {
      throw new AppError(422, "unprocessable_entity", "Envie um formulário multipart com o campo de arquivo.");
    }
    const file = form.get("file");
    if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
      throw new AppError(422, "unprocessable_entity", "Nenhum arquivo recebido no campo `file`.");
    }

    const bytes = new Uint8Array(await (file as Blob).arrayBuffer());
    const validation = validateIconUploadBytes(bytes);
    if (!validation.ok) {
      throw new AppError(validation.status, validation.status === 413 ? "payload_too_large" : "unprocessable_entity", validation.message);
    }

    const iconUrl = `data:${validation.mime};base64,${Buffer.from(bytes).toString("base64")}`;
    const sanityError = validateIconValue(iconUrl);
    if (sanityError) {
      throw new AppError(422, "unprocessable_entity", sanityError);
    }

    return ok(
      { icon_url: iconUrl, mime: validation.mime, size_bytes: bytes.length },
      200,
      "Ícone recebido. Salve o formulário para aplicar.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}
