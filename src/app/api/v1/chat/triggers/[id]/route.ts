import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatGrowthTriggers } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { triggerCreateSchema } from "@/lib/chat/validators";
import { triggerToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatGrowthTriggers)
    .where(and(eq(chatGrowthTriggers.id, id), eq(chatGrowthTriggers.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Gatilho não encontrado.");
  return row;
}

/** PATCH /api/v1/chat/triggers/{id} */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = triggerCreateSchema.partial().parse(body);
    await loadOwned(companyId, id);
    const [updated] = await db
      .update(chatGrowthTriggers)
      .set({
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.channel !== undefined ? { channel: input.channel } : {}),
        ...(input.flow_id !== undefined ? { flowId: input.flow_id } : {}),
        ...(input.config !== undefined ? { config: input.config } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        updatedAt: new Date(),
      })
      .where(eq(chatGrowthTriggers.id, id))
      .returning();
    return ok(triggerToApi(updated!));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/chat/triggers/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    await loadOwned(companyId, id);
    await db.delete(chatGrowthTriggers).where(eq(chatGrowthTriggers.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
