import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxBots } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { botSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxBots).where(eq(cxBots.companyId, companyId));
    return ok(rows.map((b) => ({ id: b.id, name: b.name, system_prompt: b.systemPrompt, min_confidence: b.minConfidence, is_active: b.isActive })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = botSchema.parse(body);
    const [row] = await db.insert(cxBots).values({
      companyId: ctx.companyId, name: input.name, systemPrompt: input.system_prompt, minConfidence: input.min_confidence,
    }).returning();
    return ok({ id: row.id, name: row.name, min_confidence: row.minConfidence }, 201);
  } catch (err) { return handleApiError(err); }
}
