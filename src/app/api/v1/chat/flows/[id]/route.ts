import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatFlows } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { flowUpdateSchema } from "@/lib/chat/validators";
import { flowToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatFlows)
    .where(and(eq(chatFlows.id, id), eq(chatFlows.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Fluxo não encontrado.");
  return row;
}

/** GET /api/v1/chat/flows/{id} */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    return ok(flowToApi(await loadOwned(companyId, id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/chat/flows/{id} */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = flowUpdateSchema.parse(body);
    await loadOwned(companyId, id);
    const [updated] = await db
      .update(chatFlows)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.niche_id !== undefined ? { nicheId: input.niche_id } : {}),
        ...(input.definition !== undefined ? { definition: input.definition as never } : {}),
        ...(input.trigger_type !== undefined ? { triggerType: input.trigger_type } : {}),
        ...(input.trigger_config !== undefined ? { triggerConfig: input.trigger_config } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        updatedAt: new Date(),
      })
      .where(eq(chatFlows.id, id))
      .returning();
    return ok(flowToApi(updated!));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/chat/flows/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    await loadOwned(companyId, id);
    await db.delete(chatFlows).where(eq(chatFlows.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
