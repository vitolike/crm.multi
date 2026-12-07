import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatConversations, chatMessages, leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { sendOutgoing } from "@/lib/chat/channels";
import { chatContext, notFound } from "@/lib/chat/http";
import { saveChatMessage } from "@/lib/chat/processor";
import { inboxReplySchema } from "@/lib/chat/validators";
import { conversationToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.id, id), eq(chatConversations.companyId, companyId)))
    .limit(1);
  if (!row) throw notFound("Conversa não encontrada.");
  return row;
}

async function loadLead(leadId: string | null) {
  if (!leadId) return null;
  const [row] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  return row ?? null;
}

/** GET /api/v1/chat/inbox/{id} — conversa + mensagens + contato. */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const conv = await loadOwned(companyId, id);
    const lead = await loadLead(conv.leadId);
    const messages = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, id))
      .orderBy(asc(chatMessages.createdAt))
      .limit(200);
    const [last] = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, id))
      .orderBy(desc(chatMessages.createdAt))
      .limit(1);
    return ok({
      ...conversationToApi(conv, lead, last?.content ?? null),
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        channel: m.channel,
        meta: m.meta ?? {},
        created_at: m.createdAt,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/chat/inbox/{id} — atribuir, prioridade, status, pausar/retomar bot. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    await loadOwned(companyId, id);
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if ("assigned_to" in body) patch.assignedTo = typeof body.assigned_to === "string" ? body.assigned_to : null;
    if ("priority" in body && typeof body.priority === "string") patch.priority = body.priority;
    if ("status" in body && typeof body.status === "string") patch.status = body.status;
    if ("bot_paused" in body) patch.botPaused = Boolean(body.bot_paused);
    if ("handoff" in body) patch.handoff = Boolean(body.handoff);
    const [updated] = await db.update(chatConversations).set(patch).where(eq(chatConversations.id, id)).returning();
    const lead = await loadLead(updated!.leadId);
    return ok(conversationToApi(updated!, lead));
  } catch (err) {
    return handleApiError(err);
  }
}
