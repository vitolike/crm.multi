import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { runJourneyEnrollment } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/cx/journey-enrollments/:id/run — executa steps (e-mail via provedor de campanhas). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const updated = await runJourneyEnrollment(ctx.companyId, actorOf(ctx), id);
    return ok({
      id: updated.id, journey_id: updated.journeyId, lead_id: updated.leadId,
      status: updated.status, current_step: updated.currentStep, executions: updated.executions,
    });
  } catch (err) { return handleApiError(err); }
}
