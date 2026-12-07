import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxApprovals } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { approvalSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toApi(a: typeof cxApprovals.$inferSelect) {
  return {
    id: a.id, subject_type: a.subjectType, subject_id: a.subjectId, approvers: a.approvers,
    current_level: a.currentLevel, status: a.status, decisions: a.decisions, created_at: a.createdAt,
  };
}

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxApprovals).where(eq(cxApprovals.companyId, companyId));
    return ok(rows.map(toApi));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = approvalSchema.parse(body);
    const [row] = await db.insert(cxApprovals).values({
      companyId: ctx.companyId, subjectType: input.subject_type,
      subjectId: input.subject_id, approvers: input.approvers,
    }).returning();
    return ok(toApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
