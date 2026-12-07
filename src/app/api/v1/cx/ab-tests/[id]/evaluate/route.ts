import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";
import { abTest } from "@/lib/cx/domain";
import { z } from "zod";
import { readJson } from "@/lib/api-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  a_n: z.number().int().min(0), a_conv: z.number().int().min(0),
  b_n: z.number().int().min(0), b_conv: z.number().int().min(0),
});

/** POST /api/v1/cx/ab-tests/:id/evaluate {a_n,a_conv,b_n,b_conv} */
export async function POST(request: Request) {
  try {
    await cxContext(request);
    const body = await readJson<Record<string, unknown>>(request);
    const input = schema.parse(body);
    const result = abTest(input.a_n, input.a_conv, input.b_n, input.b_conv);
    return ok({
      ...result,
      recommendation: result.significant && result.winner
        ? `Variante ${result.winner} venceu (aplicar).`
        : "Sem significância — continuar o teste.",
    });
  } catch (err) { return handleApiError(err); }
}
