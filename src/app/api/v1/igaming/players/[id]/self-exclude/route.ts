import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayers } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, getPlayer } from "@/lib/igaming/core";
import { playerToApi } from "@/lib/igaming/service";
import { selfExcludeSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/players/:id/self-exclude {excluded, reason?}
 * Jogo responsável (spec 5.4): com excluded=true o jogador é bloqueado de
 * QUALQUER envio (todos os canais, inclusive transacionais e filas antigas —
 * a verificação acontece imediatamente antes do despacho). excluded=false
 * reverte (ex.: recurso administrativo após revisão do operador).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = selfExcludeSchema.parse(body);
    const player = await getPlayer(ctx.companyId, id);
    const [row] = await db.update(igPlayers).set({
      selfExcluded: input.excluded, updatedAt: new Date(),
    }).where(eq(igPlayers.id, player.id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), input.excluded ? "player.self_excluded" : "player.self_exclusion_revoked", "player", id, {
      reason: input.reason ?? null,
    });
    return ok(playerToApi(row));
  } catch (err) { return handleApiError(err); }
}