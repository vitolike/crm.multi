import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxJourneys } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { journeySchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxJourneys).where(eq(cxJourneys.companyId, companyId));
    return ok(rows.map((j) => ({ id: j.id, name: j.name, definition: j.definition, status: j.status })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = journeySchema.parse(body);
    const [row] = await db.insert(cxJourneys).values({
      companyId: ctx.companyId, nicheId: input.niche_id ?? undefined, name: input.name, definition: input.definition,
    }).returning();
    return ok({ id: row.id, name: row.name, definition: row.definition, status: row.status }, 201);
  } catch (err) { return handleApiError(err); }
}
