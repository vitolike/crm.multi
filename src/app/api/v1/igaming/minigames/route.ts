import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMinigames } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { minigameCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/minigames */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const rows = await db.select().from(igMinigames)
      .where(eq(igMinigames.companyId, companyId)).orderBy(asc(igMinigames.gameKey)).limit(100);
    return ok(rows.map((g) => ({
      id: g.id, game_key: g.gameKey, name: g.name, prizes: g.prizes,
      daily_limit: g.dailyLimit, cooldown_seconds: g.cooldownSeconds,
      eligibility: g.eligibility, is_active: g.isActive,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/minigames — wheel|scratch|daily_box|spin com pesos. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = minigameCreateSchema.parse(body);
    const [existing] = await db.select().from(igMinigames)
      .where(and(eq(igMinigames.companyId, ctx.companyId), eq(igMinigames.gameKey, input.game_key))).limit(1);
    const values = {
      name: input.name, prizes: input.prizes, dailyLimit: input.daily_limit,
      cooldownSeconds: input.cooldown_seconds, eligibility: input.eligibility, isActive: input.is_active,
    };
    if (existing) {
      const [row] = await db.update(igMinigames).set({ ...values, updatedAt: new Date() })
        .where(eq(igMinigames.id, existing.id)).returning();
      return ok({ id: row.id, game_key: row.gameKey, name: row.name });
    }
    const [row] = await db.insert(igMinigames).values({
      companyId: ctx.companyId, gameKey: input.game_key, ...values,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "minigame.created", "minigame", row.id, { game_key: row.gameKey });
    return ok({ id: row.id, game_key: row.gameKey, name: row.name }, 201);
  } catch (err) { return handleApiError(err); }
}
