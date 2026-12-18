import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { findPlayerByExternal, recordMessageInteraction } from "@/lib/igaming/core";
import { messageInteractionSchema } from "@/lib/igaming/validators";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/messages/:id/interaction (spec 4.3)
 * { player_id | external_player_id, action: OPENED|CLICKED|DELIVERED|READ|
 *   DISMISSED|CONVERTED, timestamp?, amount?, meta? }
 * Registra a interação (dedup de 5min por mensagem+ação), atualiza o status
 * da mensagem e a inbox; CONVERTED alimenta a receita atribuída.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = messageInteractionSchema.parse(body);
    let playerId = input.player_id ?? null;
    if (!playerId && input.external_player_id) {
      const player = await findPlayerByExternal(ctx.companyId, input.external_player_id);
      if (!player) throw notFound("Jogador");
      playerId = player.id;
    }
    if (!playerId) throw notFound("Jogador (informe player_id ou external_player_id)");
    const result = await recordMessageInteraction(ctx.companyId, actorOfIg(ctx), {
      messageId: id,
      playerId: playerId!,
      action: input.action,
      amount: input.amount,
      meta: input.meta as Record<string, unknown>,
      at: input.timestamp ? new Date(input.timestamp) : undefined,
    });
    return ok({
      message_id: id, action: input.action, duplicate: result.duplicate,
      event_id: result.event?.id ?? null, message_status: result.message.status,
    }, result.duplicate ? 200 : 201);
  } catch (err) { return handleApiError(err); }
}