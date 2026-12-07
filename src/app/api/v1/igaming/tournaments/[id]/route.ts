import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igTournaments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { z } from "zod";
import { getTournamentRow, tournamentToApi } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/tournaments/:id */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    return ok(tournamentToApi(await getTournamentRow(companyId, id)));
  } catch (err) { return handleApiError(err); }
}

const patchSchema = z.object({
  status: z.enum(["draft", "active", "cancelled"]).optional(),
  name: z.string().min(1).max(200).optional(),
  starts_at: z.string().datetime().nullable().optional(),
  ends_at: z.string().datetime().nullable().optional(),
});

/** PATCH /api/v1/igaming/tournaments/:id — ativa/cancela ou ajusta janela. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getTournamentRow(ctx.companyId, id);
    const input = patchSchema.parse(body);
    const patch: Partial<typeof igTournaments.$inferInsert> = { updatedAt: new Date() };
    if (input.status !== undefined) patch.status = input.status;
    if (input.name !== undefined) patch.name = input.name;
    if (input.starts_at !== undefined) patch.startsAt = input.starts_at ? new Date(input.starts_at) : null;
    if (input.ends_at !== undefined) patch.endsAt = input.ends_at ? new Date(input.ends_at) : null;
    const [row] = await db.update(igTournaments).set(patch)
      .where(and(eq(igTournaments.id, id), eq(igTournaments.companyId, ctx.companyId))).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "tournament.updated", "tournament", id, { fields: Object.keys(patch) });
    return ok(tournamentToApi(row));
  } catch (err) { return handleApiError(err); }
}
