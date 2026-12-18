import { z } from "zod";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { createSavedList, listSavedLists, listToListApi } from "@/lib/lists";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  metric: z.string().min(1).max(60).optional(),
  window_days: z.number().int().min(1).max(3650).nullable().optional(),
  filters: z.record(z.unknown()).optional(),
});

/** GET /api/v1/lists?company_id= — listas salvas da empresa. */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    return ok(await listSavedLists(companyId));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/lists {company_id, name, metric?, window_days?, filters?} — salva uma lista. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = createSchema.parse(body);
    const row = await createSavedList(ctx.companyId, actorOfIg(ctx), input);
    return ok(listToListApi(row), 201);
  } catch (err) { return handleApiError(err); }
}