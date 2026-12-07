import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igJourneys, igJourneyVersions } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { getJourneyRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/journeys/:id/publish — snapshot versionado + status published. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const journey = await getJourneyRow(ctx.companyId, id);
    const version = journey.version + 1;
    await db.insert(igJourneyVersions).values({
      companyId: ctx.companyId, journeyId: id, version,
      definition: journey.definition, status: "published", createdBy: actorOfIg(ctx),
    });
    const [row] = await db.update(igJourneys)
      .set({ status: "published", version, updatedAt: new Date() }).where(eq(igJourneys.id, id)).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "journey.published", "journey", id, { version });
    return ok({ id: row.id, name: row.name, status: row.status, version: row.version });
  } catch (err) { return handleApiError(err); }
}
