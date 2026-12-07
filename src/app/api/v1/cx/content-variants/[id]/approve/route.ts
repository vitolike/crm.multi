import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxContentVariants } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/content-variants/:id/approve */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const [row] = await db.update(cxContentVariants).set({ status: "approved" })
      .where(and(eq(cxContentVariants.id, id), eq(cxContentVariants.companyId, ctx.companyId))).returning();
    if (!row) throw notFound("Variante de conteúdo");
    return ok({ id: row.id, status: row.status, subject: row.subject, ab_group: row.abGroup });
  } catch (err) { return handleApiError(err); }
}
