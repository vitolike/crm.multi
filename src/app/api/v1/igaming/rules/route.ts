import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igAutomationRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { parseConditionTree, ruleCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { ruleToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/rules?active_only= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const activeOnly = new URL(request.url).searchParams.get("active_only") === "1";
    const rows = await db.select().from(igAutomationRules)
      .where(and(eq(igAutomationRules.companyId, companyId),
        ...(activeOnly ? [eq(igAutomationRules.isActive, true)] : [])))
      .orderBy(asc(igAutomationRules.priority), asc(igAutomationRules.createdAt)).limit(200);
    return ok(rows.map(ruleToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/rules — regra if-then event-driven. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = ruleCreateSchema.parse(body);
    const conditions = parseConditionTree(input.conditions);
    const [row] = await db.insert(igAutomationRules).values({
      companyId: ctx.companyId, name: input.name, eventType: input.event_type,
      conditions, actions: input.actions, elseActions: input.else_actions,
      accumulator: input.accumulator, rateLimit: input.rate_limit,
      priority: input.priority, isActive: input.is_active,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "rule.created", "automation_rule", row.id, { name: row.name, event_type: row.eventType });
    return ok(ruleToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
