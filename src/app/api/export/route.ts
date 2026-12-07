import { NextResponse } from "next/server";
import { fail, handleApiError } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import { getScope } from "@/lib/scope";
import {
  assertExportDownloadable,
  createLeadExportJob,
  normalizeExportFormat,
} from "@/lib/lead-io-service";
import type { LeadListParams } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/export?company_id=&niche_id=&status=&source=&q=&tag=&format=
 *     &delimiter=&columns=&include_inactive=1&cf_<campo>=
 * Exporta os leads visiveis (sessao + escopo) — legado direto, agora auditado
 * (lead_exports) e com rate limit. Volumes pequenos baixam na hora; grandes
 * retornam 202 JSON {data:{id,download_url:null}} — conclua com
 * POST /api/export/:id/dispatch e baixe em GET /api/export/:id.
 * Formatos: csv (padrao, BOM+;), xlsx, json, txt, tsv.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return fail(401, "unauthorized", "Sessão inválida.");

    const url = new URL(request.url);
    const scope = await getScope();
    const custom_filters: Record<string, string> = {};
    for (const [k, v] of url.searchParams.entries()) {
      if (k.startsWith("cf_") && v) custom_filters[k.slice(3)] = v;
    }
    const filters: LeadListParams = {
      company_id: url.searchParams.get("company_id") || scope.companyId || undefined,
      niche_id: url.searchParams.get("niche_id") || scope.nicheId || undefined,
      status: url.searchParams.get("status") || undefined,
      source: url.searchParams.get("source") || undefined,
      q: url.searchParams.get("q") || undefined,
      tag: url.searchParams.get("tag") || undefined,
      created_from: url.searchParams.get("created_from") || undefined,
      created_to: url.searchParams.get("created_to") || undefined,
      custom_filters: Object.keys(custom_filters).length ? custom_filters : undefined,
    };
    const columnsParam = url.searchParams.get("columns");
    const { job, processed } = await createLeadExportJob({
      actor: user.email,
      filters,
      requestedColumns: columnsParam ? columnsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      includeInactive: url.searchParams.get("include_inactive") === "1",
      format: normalizeExportFormat(url.searchParams.get("format")),
      delimiter: url.searchParams.get("delimiter") || undefined,
    });

    if (!processed || job.status !== "ready") {
      return NextResponse.json(
        {
          success: true,
          data: {
            id: job.id,
            status: job.status,
            message: "Exportacao grande enfileirada. Chame POST /api/export/:id/dispatch e baixe em GET /api/export/:id.",
          },
        },
        { status: 202 },
      );
    }

    assertExportDownloadable(job);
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
  } catch (err) {
    return handleApiError(err);
  }
}
