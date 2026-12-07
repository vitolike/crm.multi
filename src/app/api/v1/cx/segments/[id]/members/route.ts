import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { cxSegments, leads } from "@/db/schema";
import { handleApiError, okList } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { evaluateSegmentDb, leadCtx } from "@/lib/cx/service";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/segments/:id/members?page=&limit= (dinâmico recalcula antes) */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await cxContext(request);
    const { id } = await params;
    const [segment] = await db.select().from(cxSegments)
      .where(and(eq(cxSegments.id, id), eq(cxSegments.companyId, ctx.companyId))).limit(1);
    if (!segment) throw notFound("Segmento");
    if (segment.isDynamic) await evaluateSegmentDb(ctx.companyId, segment);
    const [fresh] = await db.select().from(cxSegments).where(eq(cxSegments.id, id)).limit(1);
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "30") || 30));
    const ids = (fresh?.memberIds ?? []) as string[];
    const rows = ids.length
      ? await db.select().from(leads).where(inArray(leads.id, ids)).limit(limit + 1).offset((page - 1) * limit)
      : [];
    const hasMore = rows.length > limit;
    return okList(rows.slice(0, limit).map((l) => leadCtx(l, 0)), {
      page, limit, total: ids.length, pages: Math.max(1, Math.ceil(ids.length / limit)),
      next_cursor: hasMore ? String(page + 1) : null,
    });
  } catch (err) { return handleApiError(err); }
}
