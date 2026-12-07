import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { runWorkflow } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/workflows/:id/run {ticket_id?, ...} — retries + DLQ (workflow.dead_letter). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const run = await runWorkflow(ctx.companyId, actorOf(ctx), id, body);
    return ok({
      id: run.id, workflow_id: run.workflowId, status: run.status,
      attempts: run.attempts, logs: run.logs, payload: run.payload,
    });
  } catch (err) { return handleApiError(err); }
}
