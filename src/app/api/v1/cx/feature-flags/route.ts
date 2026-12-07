import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxFeatureFlags } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { forbidden } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ key: z.string().min(1).max(200), enabled: z.boolean() });

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxFeatureFlags).where(eq(cxFeatureFlags.companyId, companyId));
    return ok(Object.fromEntries(rows.map((r) => [r.key, r.enabled])));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    if (ctx.auth.via === "session" && ctx.auth.role !== "admin") throw forbidden("Feature flags: somente admin.");
    const input = schema.parse(body);
    const [existing] = await db.select().from(cxFeatureFlags)
      .where(and(eq(cxFeatureFlags.companyId, ctx.companyId), eq(cxFeatureFlags.key, input.key))).limit(1);
    if (existing) {
      await db.update(cxFeatureFlags).set({ enabled: input.enabled, updatedAt: new Date() }).where(eq(cxFeatureFlags.id, existing.id));
    } else {
      await db.insert(cxFeatureFlags).values({ companyId: ctx.companyId, key: input.key, enabled: input.enabled });
    }
    return ok({ key: input.key, enabled: input.enabled });
  } catch (err) { return handleApiError(err); }
}
