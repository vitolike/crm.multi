import { NextResponse } from "next/server";
import { fail, handleApiError, ok } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import { AppError } from "@/lib/errors";
import {
  assertExportDownloadable,
  exportJobToApi,
  getLeadExport,
  normalizeExportFormat,
  processLeadExportJob,
} from "@/lib/lead-io-service";
import type { LeadExportRow } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function loadScoped(id: string): Promise<LeadExportRow> {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, "unauthorized", "Sessao invalida.");
  const job = await getLeadExport(id);
  if (user.companyId && job.companyId && user.companyId !== job.companyId) {
    throw new AppError(404, "not_found", "Exportacao nao encontrada.");
  }
  return job;
}

function serveJob(job: LeadExportRow) {
  const isBinary = normalizeExportFormat(job.format) === "xlsx";
  const bytes = isBinary ? Buffer.from(job.content ?? "", "base64") : Buffer.from(job.content ?? "", "utf8");
  const filename = (job.filename ?? "leads.csv").replace(/["\r\n]/g, "");
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": job.contentType ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(bytes.length),
    },
  });
}

/**
 * GET /api/export/:id — download do arquivo gerado (link valido por 24h,
 * somente para usuarios da mesma empresa). 410 apos expirar.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const job = await loadScoped(id);
    assertExportDownloadable(job);
    return serveJob(job);
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/export/:id/dispatch — gera agora uma exportacao queued (volume grande). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = await getCurrentUser();
    if (!user) return fail(401, "unauthorized", "Sessao invalida.");
    if (user.role === "viewer") return fail(403, "forbidden", "Seu perfil nao pode gerar exportacoes.");
    const job = await loadScoped(id);
    if (job.status !== "ready") {
      const processed = await processLeadExportJob(id);
      return ok(exportJobToApi(processed));
    }
    return ok(exportJobToApi(job));
  } catch (err) {
    return handleApiError(err);
  }
}
