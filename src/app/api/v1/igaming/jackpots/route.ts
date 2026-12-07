import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJackpots } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { jackpotCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { jackpotToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/jackpots?status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const status = new URL(request.url).searchParams.get("status");
    const rows = await db.select().from(igJackpots)
      .where(and(eq(igJackpots.companyId, companyId), ...(status ? [eq(igJackpots.status, status)] : [])))
      .orderBy(desc(igJackpots.updatedAt)).limit(100);
    return ok(rows.map(jackpotToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/jackpots */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = jackpotCreateSchema.parse(body);
    const [row] = await db.insert(igJackpots).values({
      companyId: ctx.companyId, name: input.name, jackpotType: input.jackpot_type,
      tier: input.tier, currency: input.currency,
      balance: String(input.fixed_amount ?? input.seed_amount),
      seedAmount: String(input.seed_amount),
      fixedAmount: input.fixed_amount != null ? String(input.fixed_amount) : undefined,
      playerContributionPct: input.player_contribution_pct,
      operatorContributionPct: input.operator_contribution_pct,
      triggerProbability: input.trigger_probability, minWinAmount: String(input.min_win_amount),
      displayObfuscation: input.display_obfuscation, jurisdictionLimits: input.jurisdiction_limits,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "jackpot.created", "jackpot", row.id, { name: row.name, type: row.jackpotType });
    return ok(jackpotToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
