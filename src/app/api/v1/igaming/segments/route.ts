import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igSegments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { evaluateAndStoreSegment } from "@/lib/igaming/engagement";
import { parseConditionTree, segmentCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { segmentToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/segments */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const rows = await db.select().from(igSegments)
      .where(eq(igSegments.companyId, companyId)).orderBy(desc(igSegments.updatedAt)).limit(200);
    return ok(rows.map(segmentToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/segments — segmento estático ou dinâmico (DSL JSON). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = segmentCreateSchema.parse(body);
    const definition = parseConditionTree(input.definition);
    const [row] = await db.insert(igSegments).values({
      companyId: ctx.companyId, name: input.name, definition,
      isDynamic: input.is_dynamic,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "segment.created", "segment", row.id, { name: row.name, is_dynamic: row.isDynamic });
    if (input.is_dynamic) {
      const fresh = await evaluateAndStoreSegment(ctx.companyId, row.id);
      return ok(segmentToApi(fresh), 201);
    }
    return ok(segmentToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
