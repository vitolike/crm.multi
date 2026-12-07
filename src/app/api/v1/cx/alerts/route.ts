import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxAlertRules } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  name: z.string().min(1).max(200),
  metric: z.string().min(1).max(100),
  threshold: z.number(),
  comparator: z.enum(["<", ">", "<=", ">="]).default("<"),
  channel: z.string().max(100).default("email"),
});

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxAlertRules).where(eq(cxAlertRules.companyId, companyId));
    return ok(rows.map((a) => ({ id: a.id, name: a.name, metric: a.metric, threshold: a.threshold, comparator: a.comparator, channel: a.channel })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxAlertRules).values({
      companyId: ctx.companyId, name: input.name, metric: input.metric,
      threshold: input.threshold, comparator: input.comparator, channel: input.channel,
    }).returning();
    return ok({ id: row.id, name: row.name, metric: row.metric, threshold: row.threshold, comparator: row.comparator }, 201);
  } catch (err) { return handleApiError(err); }
}
