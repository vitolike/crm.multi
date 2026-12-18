import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { createJourneyFromBlueprint } from "@/lib/igaming/engagement";
import { blueprintCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/journeys/from-blueprint {blueprint_key, name?}
 * Cria jornada RASCUNHO a partir de um blueprint dos 4 pilares. Ajuste os
 * template_key/segmentos no definition e publique com POST /journeys/:id/publish.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = blueprintCreateSchema.parse(body);
    const { journey, blueprint } = await createJourneyFromBlueprint(ctx.companyId, actorOfIg(ctx), input);
    return ok({ journey, blueprint }, 201);
  } catch (err) { return handleApiError(err); }
}