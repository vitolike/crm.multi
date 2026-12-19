import { handleApiError, ok } from "@/lib/api-response";
import { unprocessable } from "@/lib/errors";
import { igContext } from "@/lib/igaming/http";
import { listBannersForPlayer } from "@/lib/igaming/banners";
import { getPlayer } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/igaming/banners/for-player?player_id=&slot=home&limit=20
 * Banners dinâmicos servidos CONFORME O JOGADOR (spec 2.5): filtra por
 * segmento (avaliação na hora), janela de veiculação e prioridade. É a rota
 * que o front do jogador consulta para montar o slot.
 */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const playerId = url.searchParams.get("player_id") ?? "";
    if (!playerId) throw unprocessable("player_id obrigatório.");
    const slot = url.searchParams.get("slot") || "home";
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
    await getPlayer(companyId, playerId);
    return ok({ data: await listBannersForPlayer(companyId, playerId, slot, limit) });
  } catch (err) { return handleApiError(err); }
}