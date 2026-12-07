import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMinigamePlays, igMinigames } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { num } from "@/lib/igaming/core";
import { chiSquare } from "@/lib/igaming/domain";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/minigames/:key/stats — aderência χ² dos prêmios aos pesos. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { key } = await params;
    const [game] = await db.select().from(igMinigames)
      .where(and(eq(igMinigames.companyId, companyId), eq(igMinigames.gameKey, key))).limit(1);
    if (!game) throw notFound("Minijogo");
    const plays = await db.select({ prizeKey: igMinigamePlays.prizeKey }).from(igMinigamePlays)
      .where(and(eq(igMinigamePlays.companyId, companyId), eq(igMinigamePlays.minigameId, game.id))).limit(100000);
    const prizes = (game.prizes ?? []) as Array<Record<string, unknown>>;
    const keys = prizes.map((p) => String(p.key));
    const observed = keys.map((k) => plays.filter((p) => p.prizeKey === k).length);
    const weights = prizes.map((p) => num(p.weight));
    const { chi2, df, expected } = chiSquare(observed, weights);
    return ok({
      game_key: key, plays: observed.reduce((a, b) => a + b, 0),
      prizes: keys.map((k, i) => ({ key: k, weight: weights[i], observed: observed[i], expected: Math.round(expected[i] * 100) / 100 })),
      chi_square: chi2, degrees_of_freedom: df,
    });
  } catch (err) { return handleApiError(err); }
}
