import { z } from "zod";
import { fail, handleApiError, ok, readJson } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import {
  getLeadImport,
  importJobToApi,
  processLeadImportChunk,
} from "@/lib/lead-io-service";
import { AppError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadScoped(id: string) {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, "unauthorized", "Sessao invalida.");
  const job = await getLeadImport(id);
  if (user.companyId && user.companyId !== job.companyId) {
    throw new AppError(404, "not_found", "Importacao nao encontrada.");
  }
  return { user, job };
}

/** GET /api/imports/:id — status/contagens/erros (polling do wizard). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { job } = await loadScoped(id);
    return ok(importJobToApi(job));
  } catch (err) {
    return handleApiError(err);
  }
}

const dispatchSchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).optional().default(500),
});

/** POST /api/imports/:id/dispatch {limit} — processa o proximo chunk (retomavel). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user } = await loadScoped(id);
    if (user.role === "viewer") return fail(403, "forbidden", "Seu perfil nao pode importar leads.");
    const { limit } = dispatchSchema.parse(await readJson(request).catch(() => ({})));
    const job = await processLeadImportChunk(id, limit);
    return ok(importJobToApi(job));
  } catch (err) {
    return handleApiError(err);
  }
}
