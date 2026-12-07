import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxBotConversations } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { createTicket, ticketToApi } from "@/lib/cx/service";
import { notFound } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  conversation_id: z.string().uuid(),
  subject: z.string().max(500).default("Handoff do bot"),
});

/** POST /api/v1/cx/bots/chat/handoff — cria ticket com a transcrição resumida anexada. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [conv] = await db.select().from(cxBotConversations)
      .where(and(eq(cxBotConversations.id, input.conversation_id), eq(cxBotConversations.companyId, ctx.companyId))).limit(1);
    if (!conv) throw notFound("Conversa do bot");
    const transcript = ((conv.messages ?? []) as Array<{ role?: string; text?: string }>)
      .map((m) => `${m.role}: ${m.text ?? ""}`).join("\n").slice(0, 10000);
    const ticket = await createTicket(ctx.companyId, actorOf(ctx), {
      subject: input.subject,
      description: `Handoff do bot ${conv.id}:\n${transcript}`,
      channel: "chat", leadId: conv.leadId,
    });
    return ok({ ticket_id: ticket.id, ticket: ticketToApi(ticket) }, 201);
  } catch (err) { return handleApiError(err); }
}
