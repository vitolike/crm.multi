import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igRedemptions } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { num } from "@/lib/igaming/core";

/** GET /api/v1/igaming/redemptions?player_id=&status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const playerId = url.searchParams.get("player_id");
    const status = url.searchParams.get("status");
    const rows = await db.select().from(igRedemptions)
      .where(and(eq(igRedemptions.companyId, companyId),
        ...(playerId ? [eq(igRedemptions.playerId, playerId)] : []),
        ...(status ? [eq(igRedemptions.status, status as typeof igRedemptions.$inferSelect.status)] : [])))
      .orderBy(desc(igRedemptions.createdAt)).limit(200);
    return ok(rows.map((r) => ({
      id: r.id, player_id: r.playerId, item_id: r.itemId, points_spent: num(r.pointsSpent),
      status: r.status, bonus_id: r.bonusId, meta: r.meta, created_at: r.createdAt, updated_at: r.updatedAt,
    })));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
