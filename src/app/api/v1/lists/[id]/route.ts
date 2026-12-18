import { z } from "zod";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import {
  deleteSavedList, getSavedList, listToListApi, savedListMembers, updateSavedList,
} from "@/lib/lists";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).optional(),
  metric: z.string().min(1).max(60).optional(),
  window_days: z.number().int().min(1).max(3650).nullable().optional(),
  filters: z.record(z.unknown()).optional(),
});

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/lists/:id?company_id=&limit=&q= — lista salva + membros (top-N na hora). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getSavedList(companyId, id); // 404 se não for da empresa
    const url = new URL(request.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
    const q = url.searchParams.get("q");
    return ok(await savedListMembers(companyId, id, { limit, q: q && q.trim() ? q : null }));
  } catch (err) { return handleApiError(err); }
}

/** PATCH /api/v1/lists/:id {company_id, ...} — edita a definição da lista. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = patchSchema.parse(body);
    const row = await updateSavedList(ctx.companyId, id, input);
    return ok(listToListApi(row));
  } catch (err) { return handleApiError(err); }
}

/** DELETE /api/v1/lists/:id?company_id= — remove a lista salva. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await deleteSavedList(ctx.companyId, id);
    return ok({ id, deleted: true });
  } catch (err) { return handleApiError(err); }
}