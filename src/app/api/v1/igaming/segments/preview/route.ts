import { handleApiError, ok, readJson } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { evaluateSegmentMembers } from "@/lib/igaming/engagement";
import { findPlayerByExternal, getPlayer } from "@/lib/igaming/core";
import { buildPlayerContext } from "@/lib/igaming/core";
import { evalConditionTree, type ConditionTree } from "@/lib/igaming/domain";
import { parseConditionTree, segmentCreateSchema } from "@/lib/igaming/validators";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  definition: segmentCreateSchema.shape.definition,
  sample_player_id: z.string().uuid().optional(),
  external_player_id: z.string().max(200).optional(),
});

/** POST /api/v1/igaming/segments/preview — estima tamanho (± amostra) sem salvar. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = schema.parse(body);
    const definition = parseConditionTree(input.definition);
    const { memberIds } = await evaluateSegmentMembers(ctx.companyId, definition);
    let sample: Record<string, unknown> | null = null;
    const player = input.sample_player_id
      ? await getPlayer(ctx.companyId, input.sample_player_id)
      : input.external_player_id ? await findPlayerByExternal(ctx.companyId, input.external_player_id) : null;
    if (player) {
      const { ctx: pctx } = await buildPlayerContext(ctx.companyId, player);
      sample = { player_id: player.id, matches: evalConditionTree(definition as unknown as ConditionTree, pctx) };
    }
    return ok({ estimated_size: memberIds.length, sample_player_ids: memberIds.slice(0, 20), sample });
  } catch (err) { return handleApiError(err); }
}
