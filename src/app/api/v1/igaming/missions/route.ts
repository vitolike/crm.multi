import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMissions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { missionCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function missionToApi(m: typeof igMissions.$inferSelect) {
  return {
    id: m.id, company_id: m.companyId, name: m.name, kind: m.kind, goal: m.goal,
    target: num(m.target), reward_points: num(m.rewardPoints),
    reward_bonus_template_id: m.rewardBonusTemplateId, parent_mission_id: m.parentMissionId,
    claim_mode: m.claimMode, starts_at: m.startsAt, ends_at: m.endsAt, is_active: m.isActive,
    created_at: m.createdAt,
  };
}

/** GET /api/v1/igaming/missions?active_only= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const activeOnly = new URL(request.url).searchParams.get("active_only") === "1";
    const rows = await db.select().from(igMissions)
      .where(and(eq(igMissions.companyId, companyId), ...(activeOnly ? [eq(igMissions.isActive, true)] : [])))
      .orderBy(desc(igMissions.createdAt)).limit(200);
    return ok(rows.map(missionToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/missions */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = missionCreateSchema.parse(body);
    const [row] = await db.insert(igMissions).values({
      companyId: ctx.companyId, name: input.name, kind: input.kind, goal: input.goal,
      target: String(input.target), rewardPoints: String(input.reward_points),
      rewardBonusTemplateId: input.reward_bonus_template_id ?? undefined,
      parentMissionId: input.parent_mission_id ?? undefined, claimMode: input.claim_mode,
      startsAt: input.starts_at ? new Date(input.starts_at) : undefined,
      endsAt: input.ends_at ? new Date(input.ends_at) : undefined,
      isActive: input.is_active,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "mission.created", "mission", row.id, { name: row.name, kind: row.kind });
    return ok(missionToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
