import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatTagDefs } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** DELETE /api/v1/chat/tags/{id} — remove a definição (não apaga das conversas/leads). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const [row] = await db
      .select()
      .from(chatTagDefs)
      .where(and(eq(chatTagDefs.id, id), eq(chatTagDefs.companyId, companyId)))
      .limit(1);
    if (!row) throw notFound("Tag não encontrada.");
    await db.delete(chatTagDefs).where(eq(chatTagDefs.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
