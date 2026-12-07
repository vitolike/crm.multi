import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatConversations, leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { sendOutgoing } from "@/lib/chat/channels";
import { chatContext, notFound } from "@/lib/chat/http";
import { saveChatMessage } from "@/lib/chat/processor";
import { inboxReplySchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/chat/inbox/{id}/reply — humano responde (pausa o bot). */
export async function POST(request: Request, { params }: Params) {
  try {
    const { auth, companyId } = await chatContext(request);
    const { id } = await params;
    const body = parseReply(await readJson<Record<string, unknown>>(request));
    const [conv] = await db
      .select()
      .from(chatConversations)
      .where(eq(chatConversations.id, id))
      .limit(1);
    if (!conv || conv.companyId !== companyId) throw notFound("Conversa não encontrada.");

    const lead = conv.leadId
      ? ((await db.select().from(leads).where(eq(leads.id, conv.leadId)).limit(1))[0] ?? null)
      : null;

    await db
      .update(chatConversations)
      .set({ botPaused: true, handoff: true, status: "open", updatedAt: new Date() })
      .where(eq(chatConversations.id, id));

    await saveChatMessage({
      conversationId: id,
      role: "agent",
      content: body.content,
      channel: conv.channel,
      meta: { author: auth.userId ?? auth.keyName },
    });

    let send = null as Awaited<ReturnType<typeof sendOutgoing>> | null;
    if (conv.channel !== "web") {
      const recipient = conv.channel === "whatsapp" ? lead?.phone || conv.channelUserId : conv.channelUserId;
      send = await sendOutgoing(companyId, conv.channel as never, recipient, { text: body.content }, {
        lastInteractionAt: lead?.lastInteractionAt ?? null,
        phone: lead?.phone ?? null,
      }).catch((err) => ({
        ok: false,
        provider: "erro",
        providerMessageId: null,
        error: err instanceof Error ? err.message : String(err),
      }));
    }

    return ok({
      sent: send ? send.ok : true,
      simulated: send?.simulated ?? false,
      outside_window: send?.outsideWindow ?? false,
      error: send?.error ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

function parseReply(body: Record<string, unknown>) {
  return inboxReplySchema.parse(body);
}
