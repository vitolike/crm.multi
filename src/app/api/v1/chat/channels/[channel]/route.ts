import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ channel: string }> };

/** DELETE /api/v1/chat/channels/{channel} — desconecta o canal. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { channel } = await params;
    const [row] = await db
      .select()
      .from(chatChannelConnections)
      .where(and(eq(chatChannelConnections.companyId, companyId), eq(chatChannelConnections.channel, channel)))
      .limit(1);
    if (!row) throw notFound("Canal não conectado.");
    await db
      .update(chatChannelConnections)
      .set({ status: "disconnected", accessToken: null, updatedAt: new Date() })
      .where(eq(chatChannelConnections.id, row.id));
    return ok({ channel, status: "disconnected" });
  } catch (err) {
    return handleApiError(err);
  }
}
