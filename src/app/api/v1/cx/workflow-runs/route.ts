import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxWorkflowRuns } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxWorkflowRuns)
      .where(eq(cxWorkflowRuns.companyId, companyId)).orderBy(desc(cxWorkflowRuns.createdAt)).limit(100);
    return ok(rows.map((r) => ({
      id: r.id, workflow_id: r.workflowId, status: r.status, attempts: r.attempts,
      logs: r.logs, payload: r.payload, created_at: r.createdAt,
    })));
  } catch (err) { return handleApiError(err); }
}
