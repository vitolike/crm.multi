import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxKbCategories } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().min(1).max(200),
  parent_id: z.string().uuid().optional().nullable(),
});

/** GET/POST /api/v1/cx/kb/categories */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxKbCategories).where(eq(cxKbCategories.companyId, companyId));
    return ok(rows.map((c) => ({ id: c.id, name: c.name, parent_id: c.parentId })));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxKbCategories).values({
      companyId: ctx.companyId, name: input.name, parentId: input.parent_id ?? undefined,
    }).returning();
    return ok({ id: row.id, name: row.name, parent_id: row.parentId }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
