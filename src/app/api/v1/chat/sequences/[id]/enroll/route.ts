import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { enrollInSequence } from "@/lib/chat/sequences-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ lead_id: z.string().uuid() });

/** POST /api/v1/chat/sequences/{id}/enroll {lead_id} */
export async function POST(request: Request, { params }: Params) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const { id } = await params;
    const { lead_id } = schema.parse(body);
    const [lead] = await db.select().from(leads).where(eq(leads.id, lead_id)).limit(1);
    if (!lead || lead.companyId !== companyId) throw notFound("Lead não encontrado nesta empresa.");
    const enrollment = await enrollInSequence(companyId, id, lead_id);
    if (!enrollment) throw notFound("Sequência não encontrada ou vazia.");
    return ok({
      enrollment_id: enrollment.id,
      current_step: enrollment.currentStep,
      next_send_at: enrollment.nextSendAt,
      status: enrollment.status,
    }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
