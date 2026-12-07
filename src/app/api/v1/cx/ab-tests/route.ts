import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxAbTests } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().min(1).max(200),
  variant_a_id: z.string().uuid(),
  variant_b_id: z.string().uuid(),
  metric: z.string().max(100).default("click"),
});

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxAbTests).where(eq(cxAbTests.companyId, companyId));
    return ok(rows.map((t) => ({ id: t.id, name: t.name, variant_a_id: t.variantAId, variant_b_id: t.variantBId, metric: t.metric })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxAbTests).values({
      companyId: ctx.companyId, name: input.name, variantAId: input.variant_a_id,
      variantBId: input.variant_b_id, metric: input.metric,
    }).returning();
    return ok({ id: row.id, name: row.name, variant_a_id: row.variantAId, variant_b_id: row.variantBId, metric: row.metric }, 201);
  } catch (err) { return handleApiError(err); }
}
