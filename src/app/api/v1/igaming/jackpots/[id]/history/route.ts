import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJackpotContributions, igJackpotWins } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { num } from "@/lib/igaming/core";
import { getJackpotRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/jackpots/:id/history — contribuições, ganhadores e reconciliação. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const jackpot = await getJackpotRow(companyId, id);
    const contributions = await db.select().from(igJackpotContributions)
      .where(and(eq(igJackpotContributions.companyId, companyId), eq(igJackpotContributions.jackpotId, id)))
      .orderBy(desc(igJackpotContributions.createdAt)).limit(500);
    const wins = await db.select().from(igJackpotWins)
      .where(and(eq(igJackpotWins.companyId, companyId), eq(igJackpotWins.jackpotId, id)))
      .orderBy(desc(igJackpotWins.createdAt)).limit(100);
    const contributedTotal = contributions.reduce((a, c) => a + num(c.amount), 0);
    return ok({
      jackpot_id: id,
      balance: num(jackpot.balance),
      reconciliation: {
        contributions_total: Math.round(contributedTotal * 100) / 100,
        contributions_count: contributions.length,
        wins_total: Math.round(wins.reduce((a, w) => a + num(w.amount), 0) * 100) / 100,
        wins_count: wins.length,
        expected_balance: jackpot.jackpotType === "fixed" ? num(jackpot.fixedAmount ?? jackpot.seedAmount) : null,
      },
      contributions: contributions.slice(0, 100).map((c) => ({
        id: c.id, bet_id: c.betId, player_id: c.playerId, amount: num(c.amount), source: c.source, created_at: c.createdAt,
      })),
      wins: wins.map((w) => ({
        id: w.id, bet_id: w.betId, player_id: w.playerId, amount: num(w.amount), tier: w.tier, created_at: w.createdAt,
      })),
    });
  } catch (err) { return handleApiError(err); }
}
