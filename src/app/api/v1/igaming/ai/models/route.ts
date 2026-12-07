import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igAiModels } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { ensureAiModels } from "@/lib/igaming/ai";
import { aiModelCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/ai/models — registro versionado (garante os 4 modelos). */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    await ensureAiModels(companyId);
    const rows = await db.select().from(igAiModels)
      .where(eq(igAiModels.companyId, companyId))
      .orderBy(asc(igAiModels.modelKey), desc(igAiModels.createdAt)).limit(100);
    return ok(rows.map((m) => ({
      id: m.id, model_key: m.modelKey, version: m.version, status: m.status,
      params: m.params, metrics: m.metrics, created_at: m.createdAt, updated_at: m.updatedAt,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/ai/models — nova versão (draft/active); rollback = reativar versão antiga. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = aiModelCreateSchema.parse(body);
    const actives = await db.select().from(igAiModels)
      .where(and(eq(igAiModels.companyId, ctx.companyId), eq(igAiModels.modelKey, input.model_key), eq(igAiModels.status, "active")));
    if (input.status === "active") {
      for (const a of actives) {
        await db.update(igAiModels).set({ status: "archived", updatedAt: new Date() }).where(eq(igAiModels.id, a.id));
      }
    }
    const [row] = await db.insert(igAiModels).values({
      companyId: ctx.companyId, modelKey: input.model_key, version: input.version,
      status: input.status, params: input.params, metrics: input.metrics,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "ai.model_created", "ai_model", row.id, {
      model_key: row.modelKey, version: row.version, status: row.status,
    });
    return ok({ id: row.id, model_key: row.modelKey, version: row.version, status: row.status }, 201);
  } catch (err) { return handleApiError(err); }
}
