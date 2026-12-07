import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBroadcasts } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { sendChatBroadcast } from "@/lib/chat/processor";
import { broadcastToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatBroadcasts)
    .where(and(eq(chatBroadcasts.id, id), eq(chatBroadcasts.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Transmissão não encontrada.");
  return row;
}

/** GET /api/v1/chat/broadcasts/{id} */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    return ok(broadcastToApi(await loadOwned(companyId, id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/broadcasts/{id}/send — envia agora p/ o segmento. */
export const POST = async (request: Request, { params }: Params) => {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const broadcast = await loadOwned(companyId, id);
    const result = await sendChatBroadcast(broadcast);
    const [fresh] = await db.select().from(chatBroadcasts).where(eq(chatBroadcasts.id, id)).limit(1);
    return ok({ ...broadcastToApi(fresh ?? broadcast), result });
  } catch (err) {
    return handleApiError(err);
  }
};
