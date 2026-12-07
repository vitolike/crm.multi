import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igStoreItems } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit, num } from "@/lib/igaming/core";
import { storeItemCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/store-items?active_only= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const activeOnly = new URL(request.url).searchParams.get("active_only") === "1";
    const rows = await db.select().from(igStoreItems)
      .where(and(eq(igStoreItems.companyId, companyId), ...(activeOnly ? [eq(igStoreItems.isActive, true)] : [])))
      .orderBy(asc(igStoreItems.createdAt)).limit(200);
    return ok(rows.map((i) => ({
      id: i.id, name: i.name, kind: i.kind, points_cost: num(i.pointsCost),
      stock: i.stock, per_player_limit: i.perPlayerLimit, validity_days: i.validityDays,
      bonus_template_id: i.bonusTemplateId, bonus_amount: i.bonusAmount ? num(i.bonusAmount) : null,
      is_active: i.isActive,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/store-items */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = storeItemCreateSchema.parse(body);
    const [row] = await db.insert(igStoreItems).values({
      companyId: ctx.companyId, name: input.name, kind: input.kind,
      pointsCost: String(input.points_cost), stock: input.stock ?? undefined,
      perPlayerLimit: input.per_player_limit ?? undefined, validityDays: input.validity_days ?? undefined,
      bonusTemplateId: input.bonus_template_id ?? undefined,
      bonusAmount: input.bonus_amount != null ? String(input.bonus_amount) : undefined,
      isActive: input.is_active,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "store_item.created", "store_item", row.id, { name: row.name });
    return ok({ id: row.id, name: row.name, kind: row.kind, points_cost: num(row.pointsCost) }, 201);
  } catch (err) { return handleApiError(err); }
}
