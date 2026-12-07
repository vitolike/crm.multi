import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { evaluateModel } from "@/lib/igaming/ai";
import { aiEvaluateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/ai/evaluate {model_key, examples:[{score,label}]} — AUC vs meta 0,75. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = aiEvaluateSchema.parse(body);
    const r = await evaluateModel(ctx.companyId, actorOfIg(ctx), input.model_key, input.examples);
    return ok(r);
  } catch (err) { return handleApiError(err); }
}
