import { z } from "zod";
import { assertCompanyScope, authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { forbidden } from "@/lib/errors";
import {
  createLeadField,
  listEffectiveLeadFields,
  listLeadFieldRows,
  rowToFieldDef,
} from "@/lib/lead-fields";
import { leadFieldCreateSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  niche_id: z.string().uuid(),
  company_id: z.string().uuid().optional(),
  include_inactive: z.coerce.boolean().optional(),
  effective: z.coerce.boolean().optional(),
});

/**
 * GET /api/v1/lead-fields?niche_id=&company_id=&include_inactive=1
 * Schema efetivo do nicho/empresa (legado + lead_fields) ou, com
 * effective=0, somente as linhas de lead_fields do escopo exato.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticate(request);
    const url = new URL(request.url);
    const q = listQuerySchema.parse(Object.fromEntries(url.searchParams));
    const companyId = scopedCompanyId(auth, q.company_id) ?? null;
    if (q.effective === false) {
      const rows = await listLeadFieldRows({
        niche_id: q.niche_id,
        company_id: companyId,
        includeInactive: q.include_inactive ?? false,
      });
      return ok(rows.map((r) => ({ id: r.id, niche_id: r.nicheId, company_id: r.companyId, ...rowToFieldDef(r) })));
    }
    const defs = await listEffectiveLeadFields(q.niche_id, companyId, {
      includeInactive: q.include_inactive ?? false,
    });
    return ok(defs);
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/v1/lead-fields — cria campo dinamico (auditoria registrada).
 * Chave restrita a uma empresa nao cria campo global (company_id nulo).
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const input = leadFieldCreateSchema.parse(await readJson(request));
    assertCompanyScope(auth, input.company_id);
    if (auth.companyId && !input.company_id) {
      throw forbidden("Esta API Key nao pode criar campo global (sem empresa).");
    }
    const row = await createLeadField(input, `api:${auth.keyName}`);
    return ok({ id: row.id, niche_id: row.nicheId, company_id: row.companyId, ...rowToFieldDef(row) }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
