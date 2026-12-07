import { z } from "zod";
import { authenticate } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { forbidden } from "@/lib/errors";
import { getLeadFieldRow, reorderLeadFields } from "@/lib/lead-fields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reorderSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
});

/**
 * POST /api/v1/lead-fields/reorder {ids:[...]}
 * Reordena campos (ids na nova ordem). Chave restrita a empresa so reordena
 * campos da propria empresa (ou globais do nicho usados por ela — restrito:
 * globais tambem sao bloqueados para nao afetar outras empresas).
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const { ids } = reorderSchema.parse(await readJson(request));
    if (auth.companyId) {
      for (const id of ids) {
        const row = await getLeadFieldRow(id).catch(() => null);
        if (!row || row.companyId !== auth.companyId) {
          throw forbidden("Esta API Key so pode reordenar campos da propria empresa.");
        }
      }
    }
    await reorderLeadFields(ids, `api:${auth.keyName}`);
    return ok({ reordered: ids.length });
  } catch (err) {
    return handleApiError(err);
  }
}
