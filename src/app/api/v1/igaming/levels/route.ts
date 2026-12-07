import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igLevels } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { levelCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/levels — curva configurada (vazia = curva padrão do domínio). */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const rows = await db.select().from(igLevels)
      .where(eq(igLevels.companyId, companyId)).orderBy(asc(igLevels.level));
    return ok(rows.map((r) => ({
      id: r.id, level: r.level, xp_required: num(r.xpRequired),
      reward_points: num(r.rewardPoints), badge: r.badge,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/levels — upsert por nível. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = levelCreateSchema.parse(body);
    const existing = await db.select().from(igLevels)
      .where(eq(igLevels.companyId, ctx.companyId)).limit(1000);
    const found = existing.find((r) => r.level === input.level);
    if (found) {
      const [row] = await db.update(igLevels).set({
        xpRequired: String(input.xp_required), rewardPoints: String(input.reward_points), badge: input.badge,
      }).where(eq(igLevels.id, found.id)).returning();
      return ok({ id: row.id, level: row.level, xp_required: num(row.xpRequired), reward_points: num(row.rewardPoints) });
    }
    const [row] = await db.insert(igLevels).values({
      companyId: ctx.companyId, level: input.level,
      xpRequired: String(input.xp_required), rewardPoints: String(input.reward_points), badge: input.badge,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "level.created", "ig_level", row.id, { level: row.level });
    return ok({ id: row.id, level: row.level, xp_required: num(row.xpRequired), reward_points: num(row.rewardPoints) }, 201);
  } catch (err) { return handleApiError(err); }
}
