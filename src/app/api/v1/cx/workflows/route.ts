import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxWorkflows } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { workflowSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxWorkflows).where(eq(cxWorkflows.companyId, companyId));
    return ok(rows.map((w) => ({ id: w.id, name: w.name, definition: w.definition, is_active: w.isActive, version: w.version })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = workflowSchema.parse(body);
    const [row] = await db.insert(cxWorkflows).values({
      companyId: ctx.companyId, name: input.name, definition: input.definition,
    }).returning();
    return ok({ id: row.id, name: row.name, definition: row.definition, version: row.version }, 201);
  } catch (err) { return handleApiError(err); }
}
