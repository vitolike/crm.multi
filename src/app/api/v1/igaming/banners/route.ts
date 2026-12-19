import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { bannerToApi, createBanner, listBanners } from "@/lib/igaming/banners";
import { bannerCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET  /api/v1/igaming/banners?slot=&active= — lista banners (admin/painel).
 * POST /api/v1/igaming/banners — cria banner dinâmico (spec 2.5): slot,
 * segmento opcional, janela de veiculação e prioridade.
 */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const url = new URL(request.url);
    const slot = url.searchParams.get("slot") || undefined;
    const activeRaw = url.searchParams.get("active");
    const active = activeRaw == null ? undefined : activeRaw === "true";
    const rows = await listBanners(companyId, { slot, active });
    return ok({ data: rows.map(bannerToApi) });
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = bannerCreateSchema.parse(body);
    const row = await createBanner(ctx.companyId, actorOfIg(ctx), input);
    return ok(bannerToApi(row), 201);
  } catch (err) { return handleApiError(err); }
}