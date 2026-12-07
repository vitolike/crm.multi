import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxRoutingRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { evalCondition } from "@/lib/cx/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/routing-rules/simulate {channel,priority,status,customer:{plan}} — dry-run, não persiste. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const ticketCtx: Record<string, unknown> = {
      channel: body.channel ?? "web_form", priority: body.priority ?? "normal", status: body.status ?? "new",
      customer: (body.customer as Record<string, unknown> | undefined) ?? {},
    };
    ticketCtx["customer.plan"] = (ticketCtx.customer as Record<string, unknown>).plan ?? "free";
    const rules = await db.select().from(cxRoutingRules)
      .where(eq(cxRoutingRules.companyId, ctx.companyId)).orderBy(asc(cxRoutingRules.priority));
    const decisions: Array<Record<string, unknown>> = [];
    for (const rule of rules) {
      if (!rule.isActive) continue;
      try {
        const matched = rule.condition ? evalCondition(rule.condition, ticketCtx) : false;
        decisions.push({ rule_id: rule.id, name: rule.name, matched, actions: matched ? rule.actions : null });
        if (matched) break;
      } catch (err) {
        decisions.push({ rule_id: rule.id, name: rule.name, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return ok({ decisions, persisted: false });
  } catch (err) {
    return handleApiError(err);
  }
}
