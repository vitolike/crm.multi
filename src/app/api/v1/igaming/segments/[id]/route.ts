import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igSegments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { parseConditionTree, segmentCreateSchema } from "@/lib/igaming/validators";
import { getSegmentRow, segmentToApi } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/segments/:id */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    return ok(segmentToApi(await getSegmentRow(companyId, id)));
  } catch (err) { return handleApiError(err); }
}

/** PATCH /api/v1/igaming/segments/:id */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getSegmentRow(ctx.companyId, id);
    const input = segmentCreateSchema.partial().parse(body);
    const patch: Partial<typeof igSegments.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.definition !== undefined) patch.definition = parseConditionTree(input.definition);
    if (input.is_dynamic !== undefined) patch.isDynamic = input.is_dynamic;
    const [row] = await db.update(igSegments).set(patch)
      .where(and(eq(igSegments.id, id), eq(igSegments.companyId, ctx.companyId))).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "segment.updated", "segment", id, { fields: Object.keys(patch) });
    return ok(segmentToApi(row));
  } catch (err) { return handleApiError(err); }
}

/** DELETE /api/v1/igaming/segments/:id */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getSegmentRow(ctx.companyId, id);
    await db.delete(igSegments).where(and(eq(igSegments.id, id), eq(igSegments.companyId, ctx.companyId)));
    await audit(ctx.companyId, actorOfIg(ctx), "segment.deleted", "segment", id, {});
    return ok({ id, deleted: true });
  } catch (err) { return handleApiError(err); }
}
