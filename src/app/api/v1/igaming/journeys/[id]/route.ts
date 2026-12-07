import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneys, igJourneyVersions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { journeyPatchSchema } from "@/lib/igaming/validators";
import { getJourneyRow, journeyToApi } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/journeys/:id — jornada + versões publicadas. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const j = await getJourneyRow(companyId, id);
    const versions = await db.select().from(igJourneyVersions)
      .where(eq(igJourneyVersions.journeyId, id)).orderBy(asc(igJourneyVersions.version));
    return ok({ ...journeyToApi(j), versions: versions.map((v) => ({ version: v.version, status: v.status, created_at: v.createdAt })) });
  } catch (err) { return handleApiError(err); }
}

/** PUT/PATCH /api/v1/igaming/journeys/:id — edita (nova versão lógica ao publicar). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = journeyPatchSchema.parse(body);
    await getJourneyRow(ctx.companyId, id);
    const patch: Partial<typeof igJourneys.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.definition !== undefined) patch.definition = input.definition;
    if (input.schedule !== undefined) patch.schedule = input.schedule;
    if (input.status !== undefined) patch.status = input.status;
    const [row] = await db.update(igJourneys).set(patch)
      .where(and(eq(igJourneys.id, id), eq(igJourneys.companyId, ctx.companyId))).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "journey.updated", "journey", id, { fields: Object.keys(patch) });
    return ok(journeyToApi(row));
  } catch (err) { return handleApiError(err); }
}

export const PATCH = PUT;

/** DELETE /api/v1/igaming/journeys/:id — arquiva (não apaga histórico de runs). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getJourneyRow(ctx.companyId, id);
    const [row] = await db.update(igJourneys).set({ status: "archived", updatedAt: new Date() })
      .where(eq(igJourneys.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "journey.archived", "journey", id, {});
    return ok(journeyToApi(row));
  } catch (err) { return handleApiError(err); }
}
