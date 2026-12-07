import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext, notFound } from "@/lib/chat/http";
import { resolveConversation, saveChatMessage } from "@/lib/chat/processor";
import { sendOutgoing } from "@/lib/chat/channels";
import type { ChatChannel } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sendSchema = z.object({
  channel: z.enum(["web", "whatsapp", "instagram", "messenger", "telegram", "tiktok"]).optional(),
  channel_user_id: z.string().trim().min(1).optional(),
  lead_id: z.string().trim().optional(),
  message: z.object({
    text: z.string().min(1).max(10000),
    image_url: z.string().max(4000).optional(),
    buttons: z.array(z.object({ label: z.string().max(60), url: z.string().max(2000).optional(), postback: z.string().max(1000).optional() })).max(13).optional(),
    quick_replies: z.array(z.string().max(80)).max(13).optional(),
    message_tag: z.string().max(80).optional(),
  }),
});

/** POST /api/v1/chat/send — envio ad-hoc (API pública estilo ManyChat). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = sendSchema.parse(body);

    let lead = null as (typeof leads.$inferSelect) | null;
    if (input.lead_id) {
      const [row] = await db.select().from(leads).where(eq(leads.id, input.lead_id)).limit(1);
      lead = row ?? null;
      if (!lead || lead.companyId !== companyId) throw notFound("Lead não encontrado nesta empresa.");
    }

    const channel = (input.channel ?? lead?.chatChannel ?? "web") as ChatChannel;
    const channelUserId = input.channel_user_id || lead?.channelUserId || "";
    if (!channelUserId && channel !== "web") throw notFound("Informe channel_user_id (ou um lead com canal vinculado).");

    const conversation = await resolveConversation({
      companyId,
      channel,
      channelUserId: channelUserId || `lead:${lead?.id ?? "anon"}`,
      leadId: lead?.id ?? null,
    });

    const recipient = channel === "whatsapp" ? lead?.phone || channelUserId : channelUserId;
    const outcome = await sendOutgoing(companyId, channel, recipient, input.message, {
      lastInteractionAt: lead?.lastInteractionAt ?? null,
      messageTag: input.message.message_tag,
      phone: lead?.phone ?? null,
    });

    await saveChatMessage({
      conversationId: conversation.id,
      role: "agent",
      content: input.message.text,
      channel,
      meta: { via: "api_send", provider: outcome.provider, simulated: outcome.simulated ?? false },
    });

    return ok({ sent: outcome.ok, simulated: outcome.simulated ?? false, provider: outcome.provider, provider_message_id: outcome.providerMessageId, error: outcome.error, outside_window: outcome.outsideWindow ?? false, conversation_id: conversation.id });
  } catch (err) {
    return handleApiError(err);
  }
}
