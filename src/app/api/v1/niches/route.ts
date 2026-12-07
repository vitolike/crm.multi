import { authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { createNiche, listNiches, nicheToApi } from "@/lib/services";
import { nicheCreateSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/niches — lista todos os nichos (com stages e custom_fields). */
export async function GET(request: Request) {
  try {
    await authenticate(request);
    const rows = await listNiches();
    return ok(rows.map(nicheToApi));
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/niches — cria um nicho. */
export async function POST(request: Request) {
  try {
    await authenticate(request);
    const input = nicheCreateSchema.parse(await readJson(request));
    const niche = await createNiche(input);
    return ok(nicheToApi(niche), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
