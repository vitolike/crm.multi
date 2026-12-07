import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igPlayerScores } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getPlayer } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/players/:id/scores?model_key= — histórico de scores com explicações. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getPlayer(companyId, id);
    const url = new URL(request.url);
    const key = url.searchParams.get("model_key");
    const rows = await db.select().from(igPlayerScores)
      .where(and(eq(igPlayerScores.companyId, companyId), eq(igPlayerScores.playerId, id),
        ...(key ? [eq(igPlayerScores.modelKey, key)] : [])))
      .orderBy(desc(igPlayerScores.createdAt)).limit(100);
    return ok(rows.map((r) => ({
      id: r.id, model_key: r.modelKey, model_version: r.modelVersion, score: r.score,
      features: r.features, explanations: r.explanations, created_at: r.createdAt,
    })));
  } catch (err) { return handleApiError(err); }
}
