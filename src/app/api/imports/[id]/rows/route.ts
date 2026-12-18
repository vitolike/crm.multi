import { z } from "zod";
import { fail, handleApiError, ok, readJson } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import { appendLeadImportRows, getLeadImport, importJobToApi } from "@/lib/lead-io-service";
import { AppError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const appendSchema = z.object({
  // teto por request: o wizard fatia por bytes (~1,4 MB) para caber no
  // limite de ~4,5 MB do corpo das serverless functions (Vercel)
  rows: z.array(z.record(z.unknown())).min(1).max(20000),
});

/**
 * POST /api/imports/:id/rows {rows:[...]} — anexa um chunk de linhas a um
 * job de importação já criado (envio em chunks; a Vercel limita o corpo de
 * cada request a ~4,5 MB). Mesmo auth/regras do POST /api/imports.
 */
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
    const { rows } = appendSchema.parse(await readJson(request));
    const updated = await appendLeadImportRows(id, rows);
    return ok(importJobToApi(updated), 201);
  } catch (err) { return handleApiError(err); }
}