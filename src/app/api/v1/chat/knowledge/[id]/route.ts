import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatKnowledgeEntries } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** DELETE /api/v1/chat/knowledge/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const [owned] = await db
      .select({ id: chatKnowledgeEntries.id })
      .from(chatKnowledgeEntries)
      .where(and(eq(chatKnowledgeEntries.id, id), eq(chatKnowledgeEntries.companyId, companyId)))
      .limit(1);
    if (!owned) throw notFound("Entrada de conhecimento não encontrada.");
    await db.delete(chatKnowledgeEntries).where(eq(chatKnowledgeEntries.id, id));
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
