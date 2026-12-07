import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatTagAutomations } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { tagAutomationSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatTagAutomations)
    .where(and(eq(chatTagAutomations.id, id), eq(chatTagAutomations.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Automação não encontrada.");
  return row;
}

/** PATCH /api/v1/chat/tags/automations/{id} */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = tagAutomationSchema.partial().parse(body);
    await loadOwned(companyId, id);
    const [updated] = await db
      .update(chatTagAutomations)
      .set({
        ...(input.tag_name !== undefined ? { tagName: input.tag_name } : {}),
        ...(input.action_type !== undefined ? { actionType: input.action_type } : {}),
        ...(input.action_payload !== undefined ? { actionPayload: input.action_payload } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      })
      .where(eq(chatTagAutomations.id, id))
      .returning();
    return ok({
      id: updated!.id,
      company_id: updated!.companyId,
      tag_name: updated!.tagName,
      action_type: updated!.actionType,
      action_payload: updated!.actionPayload ?? {},
      enabled: updated!.enabled,
      created_at: updated!.createdAt,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/chat/tags/automations/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    await loadOwned(companyId, id);
    await db.delete(chatTagAutomations).where(eq(chatTagAutomations.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
