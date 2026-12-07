import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxJourneys } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const [journey] = await db.update(cxJourneys).set({ status: "published", updatedAt: new Date() })
      .where(and(eq(cxJourneys.id, id), eq(cxJourneys.companyId, ctx.companyId))).returning();
    if (!journey) throw notFound("Jornada");
    return ok({ id: journey.id, name: journey.name, status: journey.status });
  } catch (err) { return handleApiError(err); }
}
