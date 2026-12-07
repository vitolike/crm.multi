import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxSegments } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { evaluateSegmentDb } from "@/lib/cx/service";
import { notFound } from "@/lib/errors";
import { segmentToApi } from "@/lib/cx/segment-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/segments/:id/evaluate */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await cxContext(request);
    assertCanWrite(ctx);
    const { id } = await params;
    const [segment] = await db.select().from(cxSegments)
      .where(and(eq(cxSegments.id, id), eq(cxSegments.companyId, ctx.companyId))).limit(1);
    if (!segment) throw notFound("Segmento");
    const members = await evaluateSegmentDb(ctx.companyId, segment);
    const [fresh] = await db.select().from(cxSegments).where(eq(cxSegments.id, id)).limit(1);
    return ok({ count: members.length, member_ids: members, segment: segmentToApi(fresh) });
  } catch (err) { return handleApiError(err); }
}
