import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxApprovals } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent } from "@/lib/cx/service";
import { notFound, unprocessable } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  decision: z.enum(["approved", "rejected"]),
  comment: z.string().max(2000).default(""),
});

/** POST /api/v1/cx/approvals/:id/decide {decision,comment} — multinível sequencial. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const [approval] = await db.select().from(cxApprovals)
      .where(and(eq(cxApprovals.id, id), eq(cxApprovals.companyId, ctx.companyId))).limit(1);
    if (!approval) throw notFound("Aprovação");
    if (approval.status !== "pending") throw unprocessable(`Aprovação já decidida: ${approval.status}.`);
    const decisions = [...((approval.decisions ?? []) as Array<Record<string, unknown>>),
      { by: actorOf(ctx), decision: input.decision, comment: input.comment, level: approval.currentLevel }];
    let status = approval.status;
    let level = approval.currentLevel;
    if (input.decision === "rejected") status = "rejected";
    else if (approval.currentLevel + 1 >= (approval.approvers?.length ?? 0)) status = "approved";
    else { level = approval.currentLevel + 1; status = "pending"; }
    const [updated] = await db.update(cxApprovals)
      .set({ decisions, status, currentLevel: level, updatedAt: new Date() })
      .where(eq(cxApprovals.id, id)).returning();
    await emitEvent(ctx.companyId, actorOf(ctx), "approval.decided", { approval_id: id, status }, "approval", id);
    return ok({
      id: updated.id, subject_type: updated.subjectType, subject_id: updated.subjectId,
      approvers: updated.approvers, current_level: updated.currentLevel,
      status: updated.status, decisions: updated.decisions,
    });
  } catch (err) { return handleApiError(err); }
}
