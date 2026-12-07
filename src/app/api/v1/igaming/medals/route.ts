import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMedals, igPlayerMedals } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { medalCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/medals?player_id= — catálogo (+ medalhas do jogador). */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const playerId = new URL(request.url).searchParams.get("player_id");
    const rows = await db.select().from(igMedals)
      .where(eq(igMedals.companyId, companyId)).orderBy(asc(igMedals.createdAt)).limit(200);
    let owned = new Set<string>();
    if (playerId) {
      const mine = await db.select().from(igPlayerMedals)
        .where(and(eq(igPlayerMedals.companyId, companyId), eq(igPlayerMedals.playerId, playerId)));
      owned = new Set(mine.map((m) => m.medalId));
    }
    return ok(rows.map((m) => ({
      id: m.id, medal_key: m.medalKey, name: m.name, description: m.description,
      rule: m.rule, ...(playerId ? { owned: owned.has(m.id) } : {}),
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/medals */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = medalCreateSchema.parse(body);
    const [row] = await db.insert(igMedals).values({
      companyId: ctx.companyId, medalKey: input.medal_key, name: input.name,
      description: input.description, rule: input.rule,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "medal.created", "medal", row.id, { medal_key: row.medalKey });
    return ok({ id: row.id, medal_key: row.medalKey, name: row.name, rule: row.rule }, 201);
  } catch (err) { return handleApiError(err); }
}
