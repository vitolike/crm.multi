import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { createSegmentImport } from "@/lib/igaming/engagement";
import { segmentImportSchema } from "@/lib/igaming/validators";
import { unprocessable } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Na Vercel o corpo de serverless functions e limitado a ~4,5 MB pela
// plataforma; o teto da app cai para 4 MB la (erro amigavel em vez de 413
// opaco). Fora dela, 10 MB.
const MAX_CSV_BYTES = process.env.VERCEL ? 4 * 1024 * 1024 : 10 * 1024 * 1024;

/**
 * POST /api/v1/igaming/segments/import (spec 4.4, multipart/form-data)
 * Campos: `file` (CSV) ou `csv` (texto), `name`, `overwrite` (bool),
 * `expires_at` (ISO, opcional). Retorna 202 com `job_id` para
 * acompanhamento em GET /segments/imports/:id e processamento em
 * POST /segments/imports/:id/dispatch (chunks de 500 linhas, retomável).
 * Coluna de id: external_player_id|player_id|user_id|id|external_id;
 * demais colunas viram atributos extras por jogador.
 */
export async function POST(request: Request) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const formData = await request.formData();
    const file = formData.get("file");
    let csv = typeof formData.get("csv") === "string" ? String(formData.get("csv")) : "";
    if (file && typeof file === "object" && "arrayBuffer" in file) {
      const buf = Buffer.from(await (file as File).arrayBuffer());
      if (buf.length > MAX_CSV_BYTES) throw unprocessable(`CSV excede ${MAX_CSV_BYTES / 1024 / 1024} MB.`);
      csv = buf.toString("utf8");
    }
    if (!csv.trim()) throw unprocessable("Envie o arquivo em 'file' ou o texto em 'csv'.");
    const input = segmentImportSchema.parse({
      name: formData.get("name") ?? "",
      overwrite: formData.get("overwrite") ?? false,
      expires_at: formData.get("expires_at") || null,
    });
    const { job, segment, parse } = await createSegmentImport(ctx.companyId, actorOfIg(ctx), {
      name: input.name,
      csv,
      overwrite: input.overwrite,
      expiresAt: input.expires_at ? new Date(input.expires_at) : null,
    });
    return ok({
      job_id: job.id, status: job.status, segment_id: segment.id,
      total_rows: job.totalRows, parse_errors: parse.errors, truncated: parse.truncated,
      poll: `/api/v1/igaming/segments/imports/${job.id}`,
      dispatch: `/api/v1/igaming/segments/imports/${job.id}/dispatch`,
    }, 202);
  } catch (err) { return handleApiError(err); }
}