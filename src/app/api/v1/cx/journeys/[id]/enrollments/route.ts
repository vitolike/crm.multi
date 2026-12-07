import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxJourneyEnrollments, cxJourneys } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { notFound } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ lead_id: z.string().uuid() });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { id } = await params;
    const rows = await db.select().from(cxJourneyEnrollments).where(eq(cxJourneyEnrollments.journeyId, id));
    return ok(rows.filter((r) => r.companyId === companyId).map((r) => ({
      id: r.id, journey_id: r.journeyId, lead_id: r.leadId, status: r.status,
      current_step: r.currentStep, executions: r.executions,
    })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const [journey] = await db.select().from(cxJourneys).where(eq(cxJourneys.id, id)).limit(1);
    if (!journey || journey.companyId !== ctx.companyId) throw notFound("Jornada");
    const [row] = await db.insert(cxJourneyEnrollments).values({
      companyId: ctx.companyId, journeyId: id, leadId: input.lead_id,
    }).returning();
    return ok({ id: row.id, journey_id: row.journeyId, lead_id: row.leadId, status: row.status }, 201);
  } catch (err) { return handleApiError(err); }
}
