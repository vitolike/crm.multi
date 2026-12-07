import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igTournaments } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { tournamentCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { tournamentToApi } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/tournaments?status= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const status = new URL(request.url).searchParams.get("status");
    const rows = await db.select().from(igTournaments)
      .where(and(eq(igTournaments.companyId, companyId),
        ...(status ? [eq(igTournaments.status, status as typeof igTournaments.$inferSelect.status)] : [])))
      .orderBy(desc(igTournaments.createdAt)).limit(200);
    return ok(rows.map(tournamentToApi));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/tournaments */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = tournamentCreateSchema.parse(body);
    const [row] = await db.insert(igTournaments).values({
      companyId: ctx.companyId, name: input.name, metric: input.metric,
      entryMode: input.entry_mode, segmentId: input.segment_id ?? undefined,
      prizes: input.prizes, status: input.status,
      startsAt: input.starts_at ? new Date(input.starts_at) : undefined,
      endsAt: input.ends_at ? new Date(input.ends_at) : undefined,
    }).returning();
    await audit(ctx.companyId, actorOfIg(ctx), "tournament.created", "tournament", row.id, { name: row.name, metric: row.metric });
    return ok(tournamentToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}
