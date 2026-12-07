import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igRedemptions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  status: z.enum(["pending", "approved", "shipped", "fulfilled", "cancelled"]),
  meta: z.record(z.unknown()).optional(),
});

/** PATCH /api/v1/igaming/redemptions/:id/status — fulfillment (produtos físicos). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const [current] = await db.select().from(igRedemptions)
      .where(and(eq(igRedemptions.id, id), eq(igRedemptions.companyId, ctx.companyId))).limit(1);
    if (!current) throw notFound("Resgate");
    const [row] = await db.update(igRedemptions).set({
      status: input.status, updatedAt: new Date(),
      meta: { ...(current.meta as object), ...(input.meta ?? {}) },
    }).where(eq(igRedemptions.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "redemption.status", "redemption", id, { status: input.status });
    return ok({ id: row.id, status: row.status, points_spent: num(row.pointsSpent) });
  } catch (err) { return handleApiError(err); }
}
