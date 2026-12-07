import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxSegments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { evaluateSegmentDb } from "@/lib/cx/service";
import { segmentSchema, type SegmentIn } from "@/lib/cx/validators";
import type { SegmentDefinition } from "@/lib/cx/domain";
import { segmentToApi } from "@/lib/cx/segment-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxSegments).where(eq(cxSegments.companyId, companyId));
    return ok(rows.map(segmentToApi));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = segmentSchema.parse(body) as SegmentIn;
    const [row] = await db.insert(cxSegments).values({
      companyId: ctx.companyId, nicheId: input.niche_id ?? undefined, name: input.name,
      definition: input.definition as unknown as Record<string, unknown>, isDynamic: input.is_dynamic,
    }).returning();
    if (input.is_dynamic) await evaluateSegmentDb(ctx.companyId, row);
    const [fresh] = await db.select().from(cxSegments).where(eq(cxSegments.id, row.id)).limit(1);
    return ok(segmentToApi(fresh!), 201);
  } catch (err) { return handleApiError(err); }
}
