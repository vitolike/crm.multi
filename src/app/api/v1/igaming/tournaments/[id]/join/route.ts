import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { ensureTournamentEntry } from "@/lib/igaming/engagement";
import { unprocessable } from "@/lib/errors";
import { z } from "zod";
import { getTournamentRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ player_id: z.string().uuid() });

/** POST /api/v1/igaming/tournaments/:id/join {player_id} — inscrição opt-in/manual. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const tournament = await getTournamentRow(ctx.companyId, id);
    const input = schema.parse(body);
    const entry = await ensureTournamentEntry(ctx.companyId, actorOfIg(ctx), tournament, input.player_id, true);
    if (!entry) throw unprocessable("Inscrição não permitida agora.");
    return ok({ tournament_id: id, player_id: input.player_id, entry_id: entry.id, score: Number(entry.score) });
  } catch (err) { return handleApiError(err); }
}
