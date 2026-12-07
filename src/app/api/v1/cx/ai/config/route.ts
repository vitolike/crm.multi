import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxAiConfigs } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  provider: z.string().max(100).default("mock"),
  model: z.string().max(200).default("mock-1"),
  temperature: z.number().min(0).max(2).default(0.3),
  token_budget: z.number().int().min(0).default(100000),
});

/** POST/GET /api/v1/cx/ai/config — provedor por env (OPENAI_API_KEY etc.), nunca chave no banco. */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxAiConfigs).where(eq(cxAiConfigs.companyId, companyId));
    return ok(rows.map((c) => ({ id: c.id, provider: c.provider, model: c.model, temperature: c.temperature, token_budget: c.tokenBudget })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = schema.parse(body);
    const [row] = await db.insert(cxAiConfigs).values({
      companyId: ctx.companyId, provider: input.provider, model: input.model,
      temperature: input.temperature, tokenBudget: input.token_budget,
    }).returning();
    return ok({ id: row.id, provider: row.provider, model: row.model, temperature: row.temperature, token_budget: row.tokenBudget }, 201);
  } catch (err) { return handleApiError(err); }
}
