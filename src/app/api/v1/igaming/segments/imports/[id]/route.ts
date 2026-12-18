import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igSegmentImports } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/segments/imports/:id — status do job de importação. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const [job] = await db.select().from(igSegmentImports)
      .where(and(eq(igSegmentImports.id, id), eq(igSegmentImports.companyId, companyId))).limit(1);
    if (!job) throw notFound("Importação de segmento");
    return ok({
      job_id: job.id, name: job.name, segment_id: job.segmentId, status: job.status,
      total_rows: job.totalRows, imported_rows: job.importedRows, failed_rows: job.failedRows,
      pending_rows: Array.isArray(job.rows) ? job.rows.length : 0,
      errors: job.errors, expires_at: job.expiresAt,
      created_by: job.createdBy, created_at: job.createdAt, updated_at: job.updatedAt,
    });
  } catch (err) { return handleApiError(err); }
}