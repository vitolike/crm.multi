import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxAlertRules } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { emailDashboard, emitEvent, supportDashboard } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/alerts/evaluate — dispara alert.fired p/ regras violadas. */
export async function GET(request: Request) {
  try {
    const ctx = await cxContext(request);
    const metrics = { ...(await emailDashboard(ctx.companyId)), ...(await supportDashboard(ctx.companyId)) } as unknown as Record<string, number>;
    const rules = await db.select().from(cxAlertRules).where(eq(cxAlertRules.companyId, ctx.companyId));
    const fired = [];
    for (const rule of rules) {
      const value = metrics[rule.metric];
      if (value === undefined) continue;
      const triggered = { "<": value < rule.threshold, ">": value > rule.threshold, "<=": value <= rule.threshold, ">=": value >= rule.threshold }[rule.comparator] ?? false;
      if (triggered) {
        fired.push({ alert: { id: rule.id, name: rule.name, metric: rule.metric, threshold: rule.threshold, comparator: rule.comparator }, value });
        await emitEvent(ctx.companyId, actorOf(ctx), "alert.fired", { alert_id: rule.id, metric: rule.metric, value });
      }
    }
    return ok({ fired, metrics });
  } catch (err) { return handleApiError(err); }
}
