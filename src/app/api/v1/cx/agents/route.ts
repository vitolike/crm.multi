import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxAgentProfiles } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  user_id: z.string().min(1).max(200),
  skills: z.array(z.string().max(100)).max(30).default([]),
  capacity: z.number().int().min(0).max(10000).default(10),
  shift: z.string().max(50).default("business"),
});

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxAgentProfiles).where(eq(cxAgentProfiles.companyId, companyId));
    return ok(rows.map((a) => ({ id: a.id, user_id: a.userId, skills: a.skills, capacity: a.capacity, shift: a.shift, is_active: a.isActive })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxAgentProfiles).values({
      companyId: ctx.companyId, userId: input.user_id, skills: input.skills, capacity: input.capacity, shift: input.shift,
    }).returning();
    return ok({ id: row.id, user_id: row.userId, skills: row.skills, capacity: row.capacity }, 201);
  } catch (err) { return handleApiError(err); }
}
