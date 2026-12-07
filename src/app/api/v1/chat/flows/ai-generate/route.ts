import { db } from "@/db/client";
import { chatFlows } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { generateFlow } from "@/lib/chat/ai";
import { chatContext } from "@/lib/chat/http";
import { aiGenerateSchema } from "@/lib/chat/validators";
import { flowToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/chat/flows/ai-generate
 * { business, goal, channel, save_name?, niche_id? } → rascunho de fluxo (IA ou template).
 * Com save_name, persiste e retorna o fluxo criado.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { auth, companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = aiGenerateSchema.parse(body);
    const { definition, source } = await generateFlow({
      business: input.business,
      goal: input.goal,
      channel: input.channel,
      companyId,
    });

    const saveName = typeof body.save_name === "string" && body.save_name.trim() ? body.save_name.trim() : "";
    if (saveName) {
      const [created] = await db
        .insert(chatFlows)
        .values({
          companyId,
          nicheId: typeof body.niche_id === "string" ? body.niche_id : null,
          name: saveName.slice(0, 200),
          description: `Gerado por IA (${source}) — ${input.business || ""}`.trim(),
          definition: definition as never,
          triggerType: "manual",
          triggerConfig: {},
          isActive: true,
          createdBy: auth.userId ?? auth.keyName,
        })
        .returning();
      return ok({ ...flowToApi(created!), ai_source: source }, 201);
    }
    return ok({ definition, ai_source: source });
  } catch (err) {
    return handleApiError(err);
  }
}
