import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneys, igJourneyVersions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound, unprocessable } from "@/lib/errors";
import { z } from "zod";
import { getJourneyRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ version: z.number().int().positive() });

/** POST /api/v1/igaming/journeys/:id/rollback {version} — nova versão a partir do snapshot. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const { version } = schema.parse(body);
    const journey = await getJourneyRow(ctx.companyId, id);
    const [snap] = await db.select().from(igJourneyVersions)
      .where(and(eq(igJourneyVersions.journeyId, id), eq(igJourneyVersions.version, version))).limit(1);
    if (!snap) throw notFound("Versão da jornada");
    if (version === journey.version) throw unprocessable("A jornada já está nesta versão.");
    const newVersion = journey.version + 1;
    await db.insert(igJourneyVersions).values({
      companyId: ctx.companyId, journeyId: id, version: newVersion,
      definition: snap.definition, status: "published", createdBy: actorOfIg(ctx),
    });
    const [row] = await db.update(igJourneys).set({
      definition: snap.definition, status: "published", version: newVersion, updatedAt: new Date(),
    }).where(eq(igJourneys.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "journey.rollback", "journey", id, { from_version: version, new_version: newVersion });
    return ok({ id: row.id, status: row.status, version: row.version, rolled_back_from: version });
  } catch (err) { return handleApiError(err); }
}
