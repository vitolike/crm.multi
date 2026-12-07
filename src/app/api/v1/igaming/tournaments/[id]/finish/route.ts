import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { finishTournament } from "@/lib/igaming/engagement";

/** POST /api/v1/igaming/tournaments/:id/finish — encerra e premia (idempotente). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const r = await finishTournament(ctx.companyId, actorOfIg(ctx), id);
    return ok(r);
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
