import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneys } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { journeyCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { journeyToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/journeys?status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const status = new URL(request.url).searchParams.get("status");
    const rows = await db.select().from(igJourneys)
      .where(and(eq(igJourneys.companyId, companyId), ...(status ? [eq(igJourneys.status, status as typeof igJourneys.$inferSelect.status)] : [])))
      .orderBy(desc(igJourneys.updatedAt)).limit(200);
    return ok(rows.map(journeyToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/journeys — cria rascunho (DAG trigger→…→end). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = journeyCreateSchema.parse(body);
    const [row] = await db.insert(igJourneys).values({
      companyId: ctx.companyId, name: input.name, definition: input.definition,
      schedule: input.schedule, createdBy: actorOfIg(ctx), status: "draft", version: 1,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "journey.created", "journey", row.id, { name: row.name });
    return ok(journeyToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
