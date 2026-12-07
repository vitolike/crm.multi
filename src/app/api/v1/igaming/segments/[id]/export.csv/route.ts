import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-response";
import { igContext, isAdminCtx } from "@/lib/igaming/http";
import { segmentExportCsv } from "@/lib/igaming/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/segments/:id/export.csv — PII mascarada fora do perfil admin (sessão). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    const { id } = await params;
    const mask = ctx.auth.via === "session" && !isAdminCtx(ctx);
    const { csv, rows } = await segmentExportCsv(ctx.companyId, id, mask);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="segment_${id.slice(0, 8)}.csv"`,
        "X-Row-Count": String(rows),
      },
    });
  } catch (err) { return handleApiError(err); }
}
