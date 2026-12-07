import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxContentVariants, cxSegments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { emitEvent } from "@/lib/cx/service";
import { redactPii } from "@/lib/cx/domain";
import { notFound } from "@/lib/errors";
import { personalizeSchema } from "@/lib/cx/validators";
import { resolveAiProviderId, chatCompletion } from "@/lib/chat/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/cx/content/personalize {segment_id,topic,tone}
 * Gera variantes A/B SEMPRE como draft (revisão humana obrigatória).
 * Com provedor de IA configurado (banco ou .env) usa chat/ai.ts; sem, template determinístico.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = personalizeSchema.parse(body);
    const [segment] = await db.select().from(cxSegments)
      .where(and(eq(cxSegments.id, input.segment_id), eq(cxSegments.companyId, ctx.companyId))).limit(1);
    if (!segment) throw notFound("Segmento");
    const topic = redactPii(input.topic || "novidades");
    const aiProvider = await resolveAiProviderId(ctx.companyId);
    const variants = [];
    for (const [group, cta] of [["A", "Saiba mais"], ["B", "Começar agora"]] as const) {
      let subject = `[Draft ${group}] ${topic} para você`;
      let textBody = `Olá {{contact.first_name}}! Conteúdo personalizado (${input.tone}) sobre ${topic}.`;
      if (aiProvider) {
        const generated = await chatCompletion([
          { role: "system", content: `Você gera variantes de e-mail em pt-BR, tom ${input.tone}, curtas. Responda {"subject":"...","body":"..."}.` },
          { role: "user", content: `Variante ${group} sobre: ${topic}` },
        ], { json: true, temperature: 0.5, companyId: ctx.companyId });
        if (generated) {
          try {
            const parsed = JSON.parse(generated) as { subject?: string; body?: string };
            if (parsed.subject) subject = parsed.subject;
            if (parsed.body) textBody = parsed.body;
          } catch { /* mantém template */ }
        }
      }
      const [row] = await db.insert(cxContentVariants).values({
        companyId: ctx.companyId, segmentId: input.segment_id, subject, body: textBody,
        cta, status: "draft", promptVersion: "v1", aiGenerated: true, abGroup: group,
      }).returning();
      variants.push({
        id: row.id, segment_id: row.segmentId, subject: row.subject, body: row.body,
        cta: row.cta, status: row.status, ab_group: row.abGroup, ai_generated: row.aiGenerated,
      });
    }
    await emitEvent(ctx.companyId, actorOf(ctx), "content.generated", { segment_id: input.segment_id, variants: variants.length });
    return ok({ variants, requires_approval: true, ai_provider: aiProvider ?? "mock" }, 201);
  } catch (err) { return handleApiError(err); }
}
