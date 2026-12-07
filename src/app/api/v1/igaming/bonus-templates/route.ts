import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igBonusTemplates } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { conflict } from "@/lib/errors";
import { bonusTemplateCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/bonus-templates */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const rows = await db.select().from(igBonusTemplates)
      .where(eq(igBonusTemplates.companyId, companyId)).orderBy(asc(igBonusTemplates.code)).limit(200);
    return ok(rows.map((t) => ({
      id: t.id, code: t.code, name: t.name, bonus_type: t.bonusType, config: t.config,
      budget_total: t.budgetTotal ? num(t.budgetTotal) : null,
      budget_spent: num(t.budgetSpent),
      budget_remaining: t.budgetTotal ? Math.round((num(t.budgetTotal) - num(t.budgetSpent)) * 100) / 100 : null,
      daily_cap: t.dailyCap ? num(t.dailyCap) : null, is_active: t.isActive,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/bonus-templates */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = bonusTemplateCreateSchema.parse(body);
    const [existing] = await db.select().from(igBonusTemplates)
      .where(and(eq(igBonusTemplates.companyId, ctx.companyId), eq(igBonusTemplates.code, input.code))).limit(1);
    if (existing) throw conflict(`Template ${input.code} já existe.`);
    const [row] = await db.insert(igBonusTemplates).values({
      companyId: ctx.companyId, code: input.code, name: input.name, bonusType: input.bonus_type,
      config: input.config,
      budgetTotal: input.budget_total != null ? String(input.budget_total) : undefined,
      dailyCap: input.daily_cap != null ? String(input.daily_cap) : undefined,
      isActive: input.is_active,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "bonus_template.created", "bonus_template", row.id, { code: row.code });
    return ok({ id: row.id, code: row.code, bonus_type: row.bonusType, config: row.config }, 201);
  } catch (err) { return handleApiError(err); }
}
