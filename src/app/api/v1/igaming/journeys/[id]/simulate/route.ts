import { handleApiError, ok, readJson } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { simulateJourney } from "@/lib/igaming/engagement";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ sample: z.number().int().min(1).max(500).default(20) }).optional();

/** POST /api/v1/igaming/journeys/:id/simulate {sample} — dry-run sem efeitos colaterais. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const input = schema.parse(body ?? {});
    const r = await simulateJourney(ctx.companyId, id, input?.sample ?? 20);
    return ok(r);
  } catch (err) { return handleApiError(err); }
}
