import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igAutomationRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { parseConditionTree, ruleCreateSchema } from "@/lib/igaming/validators";
import { ruleToApi } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/rules/:id */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const [r] = await db.select().from(igAutomationRules)
      .where(and(eq(igAutomationRules.id, id), eq(igAutomationRules.companyId, companyId))).limit(1);
    if (!r) throw notFound("Regra");
    return ok(ruleToApi(r));
  } catch (err) { return handleApiError(err); }
}

/** PATCH /api/v1/igaming/rules/:id — edição parcial (incrementa version). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const current = (await db.select().from(igAutomationRules)
      .where(and(eq(igAutomationRules.id, id), eq(igAutomationRules.companyId, ctx.companyId))).limit(1))[0];
    if (!current) throw notFound("Regra");
    const input = ruleCreateSchema.partial().parse(body);
    const patch: Partial<typeof igAutomationRules.$inferInsert> = {
      version: current.version + 1, updatedAt: new Date(),
    };
    if (input.name !== undefined) patch.name = input.name;
    if (input.event_type !== undefined) patch.eventType = input.event_type;
    if (input.conditions !== undefined) patch.conditions = parseConditionTree(input.conditions);
    if (input.actions !== undefined) patch.actions = input.actions;
    if (input.else_actions !== undefined) patch.elseActions = input.else_actions;
    if (input.accumulator !== undefined) patch.accumulator = input.accumulator;
    if (input.rate_limit !== undefined) patch.rateLimit = input.rate_limit;
    if (input.priority !== undefined) patch.priority = input.priority;
    if (input.is_active !== undefined) patch.isActive = input.is_active;
    const [row] = await db.update(igAutomationRules).set(patch)
      .where(and(eq(igAutomationRules.id, id), eq(igAutomationRules.companyId, ctx.companyId))).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "rule.updated", "automation_rule", id, { version: row.version });
    return ok(ruleToApi(row));
  } catch (err) { return handleApiError(err); }
}
