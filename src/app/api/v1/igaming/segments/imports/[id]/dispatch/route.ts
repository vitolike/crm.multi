import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { processSegmentImportChunk } from "@/lib/igaming/engagement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): chunk de importação de segmento (500 linhas).
export const maxDuration = 300;

/**
 * POST /api/v1/igaming/segments/imports/:id/dispatch — processa o próximo
 * chunk (500 linhas) do job; repita (cron) até done=true. Retomável: falhas
 * viram erros por linha e o job continua de onde parou.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const result = await processSegmentImportChunk(ctx.companyId, actorOfIg(ctx), id);
    return ok(result);
  } catch (err) { return handleApiError(err); }
}