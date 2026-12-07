import { authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { deleteNiche, getNiche, nicheToApi, updateNiche } from "@/lib/services";
import { nichePatchSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/v1/niches/:id — aceita UUID ou slug. */
export async function GET(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    return ok(nicheToApi(await getNiche(id)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/niches/:id — atualizacao parcial. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    const patch = nichePatchSchema.parse(await readJson(request));
    return ok(nicheToApi(await updateNiche(id, patch as Record<string, unknown>)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE /api/v1/niches/:id — bloqueado se houver leads (409). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    await authenticate(request);
    const { id } = await params;
    await deleteNiche(id);
    return ok({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
