import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxLeadScoringRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().min(1).max(200),
  condition: z.record(z.unknown()).default({}),
  points: z.number().int().default(0),
});

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxLeadScoringRules).where(eq(cxLeadScoringRules.companyId, companyId));
    return ok(rows.map((r) => ({ id: r.id, name: r.name, condition: r.condition, points: r.points, is_active: r.isActive })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxLeadScoringRules).values({
      companyId: ctx.companyId, name: input.name, condition: input.condition, points: input.points,
    }).returning();
    return ok({ id: row.id, name: row.name, condition: row.condition, points: row.points }, 201);
  } catch (err) { return handleApiError(err); }
}
