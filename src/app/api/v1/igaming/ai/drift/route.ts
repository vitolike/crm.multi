import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { driftReport, type AiModelKey } from "@/lib/igaming/ai";
import { unprocessable } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/ai/drift?model_key=churn — drift de distribuição de scores. */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const key = new URL(request.url).searchParams.get("model_key") ?? "churn";
    if (!["churn", "ltv", "next_best", "anomaly"].includes(key)) {
      throw unprocessable("model_key inválido.");
    }
    return ok(await driftReport(companyId, key as AiModelKey));
  } catch (err) { return handleApiError(err); }
}
