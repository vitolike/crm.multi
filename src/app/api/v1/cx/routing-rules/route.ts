import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxRoutingRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { validateRoutingCondition } from "@/lib/cx/service";
import { routingRuleSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toApi(r: typeof cxRoutingRules.$inferSelect) {
  return { id: r.id, name: r.name, condition: r.condition, actions: r.actions, priority: r.priority, is_active: r.isActive, version: r.version };
}

/** GET /api/v1/cx/routing-rules */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxRoutingRules)
      .where(eq(cxRoutingRules.companyId, companyId)).orderBy(asc(cxRoutingRules.priority));
    return ok(rows.map(toApi));
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/cx/routing-rules — valida sintaxe/semântica da DSL (422 se inválida). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = routingRuleSchema.parse(body);
    validateRoutingCondition(input.condition);
    const [row] = await db.insert(cxRoutingRules).values({
      companyId: ctx.companyId, name: input.name, condition: input.condition,
      actions: input.actions as Record<string, unknown>, priority: input.priority,
    }).returning();
    return ok(toApi(row), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
