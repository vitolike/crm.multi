import { handleApiError, ok, readJson } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { bannerToApi, deleteBanner, getBanner, updateBanner } from "@/lib/igaming/banners";
import { bannerPatchSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/igaming/banners/:id — detalhe. */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    return ok(bannerToApi(await getBanner(companyId, id)));
  } catch (err) { return handleApiError(err); }
}

/** PATCH /api/v1/igaming/banners/:id — edita (inclui ativar/desativar). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = bannerPatchSchema.parse(body);
    return ok(bannerToApi(await updateBanner(ctx.companyId, id, input)));
  } catch (err) { return handleApiError(err); }
}

/** DELETE /api/v1/igaming/banners/:id — remove. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch((): Record<string, unknown> => ({}));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await deleteBanner(ctx.companyId, id);
    return ok({ id, deleted: true });
  } catch (err) { return handleApiError(err); }
}