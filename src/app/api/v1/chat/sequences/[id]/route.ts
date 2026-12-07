import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatSequences } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { sequenceCreateSchema } from "@/lib/chat/validators";
import { sequenceToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatSequences)
    .where(and(eq(chatSequences.id, id), eq(chatSequences.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Sequência não encontrada.");
  return row;
}

/** GET /api/v1/chat/sequences/{id} */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    return ok(sequenceToApi(await loadOwned(companyId, id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/chat/sequences/{id} */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = sequenceCreateSchema.partial().parse(body);
    await loadOwned(companyId, id);
    const [updated] = await db
      .update(chatSequences)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.steps !== undefined ? { steps: input.steps as never } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        updatedAt: new Date(),
      })
      .where(eq(chatSequences.id, id))
      .returning();
    return ok(sequenceToApi(updated!));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/chat/sequences/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    await loadOwned(companyId, id);
    await db.delete(chatSequences).where(eq(chatSequences.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
