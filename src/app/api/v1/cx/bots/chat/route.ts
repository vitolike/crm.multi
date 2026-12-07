import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxBots, cxBotConversations } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { answerWithRag, emitEvent } from "@/lib/cx/service";
import { redactPii } from "@/lib/cx/domain";
import { resolveAiProviderId, chatCompletion } from "@/lib/chat/ai";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  message: z.string().min(1).max(5000),
  bot_id: z.string().uuid().optional().nullable(),
  conversation_id: z.string().uuid().optional().nullable(),
  lead_id: z.string().uuid().optional().nullable(),
});

/**
 * POST /api/v1/cx/bots/chat — RAG sobre KB cx_articles + FAQs (mock determinístico
 * sem chave; com OPENAI_API_KEY, a resposta contida é polida via chat/ai.ts).
 * PII é redigida antes de qualquer provider. Abaixo do limiar: handoff_required.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = schema.parse(body);
    const bots = await db.select().from(cxBots).where(eq(cxBots.companyId, ctx.companyId));
    const bot = input.bot_id ? bots.find((b) => b.id === input.bot_id) ?? null : bots[0] ?? null;
    const redacted = redactPii(input.message);
    const rag = await answerWithRag(ctx.companyId, redacted, bot?.minConfidence ?? 0.12);
    let answer = rag.answer;
    const aiProvider = await resolveAiProviderId(ctx.companyId);
    if (answer && aiProvider) {
      const polished = await chatCompletion([
        { role: "system", content: bot?.systemPrompt || "Responda usando apenas o contexto fornecido, em pt-BR, com citação do artigo quando houver." },
        { role: "user", content: `Pergunta: ${redacted}\nContexto: ${answer}` },
      ], { temperature: 0.3, companyId: ctx.companyId });
      if (polished) answer = polished;
    }
    let conv: typeof cxBotConversations.$inferSelect | undefined;
    if (input.conversation_id) {
      [conv] = await db.select().from(cxBotConversations)
        .where(and(eq(cxBotConversations.id, input.conversation_id), eq(cxBotConversations.companyId, ctx.companyId))).limit(1);
    }
    const messages = [
      ...(((conv?.messages ?? []) as Array<Record<string, unknown>>)),
      { role: "user", text: redacted },
      { role: "bot", text: answer ?? "Vou transferir para um humano.", confidence: rag.confidence, source: rag.source },
    ];
    if (conv) {
      await db.update(cxBotConversations).set({ messages, contained: rag.contained, cost: conv.cost + 0.001, updatedAt: new Date() })
        .where(eq(cxBotConversations.id, conv.id));
    } else {
      [conv] = await db.insert(cxBotConversations).values({
        companyId: ctx.companyId, botId: bot?.id ?? undefined, leadId: input.lead_id ?? undefined,
        messages, contained: rag.contained, cost: 0.001,
      }).returning();
    }
    await emitEvent(ctx.companyId, actorOf(ctx), "bot.message", { conversation_id: conv.id, contained: rag.contained, confidence: rag.confidence });
    return ok({
      ...rag, answer, conversation_id: conv.id,
      redacted_message: redacted, handoff_required: !rag.contained,
      ai_provider: aiProvider ?? "mock",
    });
  } catch (err) { return handleApiError(err); }
}
