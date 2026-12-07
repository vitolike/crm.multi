import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igEvents, igJackpots, igJourneys, igPlayers, igTournaments } from "@/db/schema";
import { analyticsOverview } from "./service";

/** Consultas server-side da tela /igaming (escopo = empresa do seletor global). */
export async function igamingPanel(companyId: string) {
  const overview = await analyticsOverview(companyId);
  const journeys = await db.select().from(igJourneys)
    .where(eq(igJourneys.companyId, companyId)).orderBy(desc(igJourneys.updatedAt)).limit(10);
  const tournaments = await db.select().from(igTournaments)
    .where(eq(igTournaments.companyId, companyId)).orderBy(desc(igTournaments.createdAt)).limit(10);
  const jackpots = await db.select().from(igJackpots)
    .where(eq(igJackpots.companyId, companyId)).orderBy(desc(igJackpots.updatedAt)).limit(10);
  const events = await db.select().from(igEvents)
    .where(eq(igEvents.companyId, companyId)).orderBy(desc(igEvents.occurredAt)).limit(15);
  const players = await db.select().from(igPlayers)
    .where(eq(igPlayers.companyId, companyId)).limit(500);
  const externalOf = new Map(players.map((p) => [p.id, p.externalPlayerId]));
  return {
    overview, journeys, tournaments, jackpots,
    events: events.map((e) => ({
      id: e.id, type: e.type, occurredAt: e.occurredAt,
      player: e.playerId ? (externalOf.get(e.playerId) ?? e.playerId.slice(0, 8)) : "—",
    })),
  };
}
