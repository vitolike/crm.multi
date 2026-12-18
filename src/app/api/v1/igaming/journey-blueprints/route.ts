import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { JOURNEY_BLUEPRINTS, validateBlueprint } from "@/lib/igaming/automation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/igaming/journey-blueprints — blueprints recomendados da spec
 * (2.7): onboarding, engajamento, retenção e reativação. Crie a jornada
 * rascunho com POST /journeys/from-blueprint {blueprint_key}.
 */
export async function GET(request: Request) {
  try {
    await igContext(request);
    return ok({
      blueprints: JOURNEY_BLUEPRINTS.map((bp) => ({
        key: bp.key, name: bp.name, pillar: bp.pillar, description: bp.description,
        nodes: bp.definition.nodes.length,
        trigger: bp.definition.trigger ?? null,
        valid: validateBlueprint(bp.definition).length === 0,
      })),
    });
  } catch (err) { return handleApiError(err); }
}