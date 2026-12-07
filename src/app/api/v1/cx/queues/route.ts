import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxQueues } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ name: z.string().min(1).max(200), skill: z.string().max(100).default(""), company_id: z.string().uuid().optional() });

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxQueues).where(eq(cxQueues.companyId, companyId));
    return ok(rows.map((q) => ({ id: q.id, name: q.name, skill: q.skill })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxQueues).values({ companyId: ctx.companyId, name: input.name, skill: input.skill }).returning();
    return ok({ id: row.id, name: row.name, skill: row.skill }, 201);
  } catch (err) { return handleApiError(err); }
}
