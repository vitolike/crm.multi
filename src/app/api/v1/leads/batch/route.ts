import { assertCompanyScope, authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { leadToApi, upsertLead } from "@/lib/services";
import { leadBatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/leads/batch (autenticado)
 * Ingestao em lote (ate 500 leads) com a mesma deduplicacao do POST unitario.
 * Body: { "leads": [ {...}, {...} ] }
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const { leads } = leadBatchSchema.parse(await readJson(request));
    for (const lead of leads) assertCompanyScope(auth, lead.company_id);

    const results = [];
    for (const lead of leads) {
      const { lead: saved, action } = await upsertLead(lead, "api:batch");
      results.push({ ...leadToApi(saved), action });
    }
    return ok({
      created: results.filter((r) => r.action === "created").length,
      updated: results.filter((r) => r.action === "updated").length,
      leads: results,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
