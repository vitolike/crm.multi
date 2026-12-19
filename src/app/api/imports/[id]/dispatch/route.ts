import { z } from "zod";
import { fail, handleApiError, ok, readJson } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import { getLeadImport, importJobToApi, processLeadImportChunk } from "@/lib/lead-io-service";
import { AppError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): chunk de importação (500 linhas) com banco remoto.
export const maxDuration = 300;

const dispatchSchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).optional().default(500),
});

/** POST /api/imports/:id/dispatch {limit} — processa o proximo chunk (retomavel). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AppError(401, "unauthorized", "Sessao invalida.");
    if (user.role === "viewer") return fail(403, "forbidden", "Seu perfil nao pode importar leads.");
    const { id } = await params;
    const job = await getLeadImport(id);
    if (user.companyId && user.companyId !== job.companyId) {
      throw new AppError(404, "not_found", "Importacao nao encontrada.");
    }
    const { limit } = dispatchSchema.parse(await readJson(request).catch(() => ({})));
    const updated = await processLeadImportChunk(id, limit);
    return ok(importJobToApi(updated));
  } catch (err) {
    return handleApiError(err);
  }
}
