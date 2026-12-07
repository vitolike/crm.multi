import { z } from "zod";
import { fail, handleApiError, ok, readJson } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import {
  createLeadExportJob,
  exportJobToApi,
  normalizeExportFormat,
} from "@/lib/lead-io-service";
import type { LeadListParams } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createExportSchema = z.object({
  filters: z
    .object({
      q: z.string().trim().max(200).optional(),
      company_id: z.string().uuid().optional(),
      niche_id: z.string().uuid().optional(),
      status: z.string().trim().max(60).optional(),
      source: z.string().trim().max(80).optional(),
      tag: z.string().trim().max(80).optional(),
      sort: z
        .enum(["created_at", "updated_at", "last_activity_at", "name", "email", "score", "status"])
        .optional(),
      order: z.enum(["asc", "desc"]).optional(),
      created_from: z.string().trim().max(40).optional(),
      created_to: z.string().trim().max(40).optional(),
      custom_filters: z.record(z.string()).optional(),
    })
    .passthrough()
    .optional()
    .default({}),
  columns: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  include_inactive: z.boolean().optional().default(false),
  format: z.string().trim().max(20).optional().default("csv"),
  delimiter: z.string().max(4).optional(),
});

/**
 * POST /api/export/jobs (sessao do painel)
 * Cria a exportacao auditada: volumes pequenos geram na hora (status ready +
 * download_url); grandes ficam queued (202) e o cliente chama
 * POST /api/export/:id/dispatch e depois baixa em GET /api/export/:id.
 * Rate limit: LEAD_EXPORT_RATE_LIMIT_PER_HOUR (padrao 10/h por usuario).
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return fail(401, "unauthorized", "Sessao invalida.");
    const body = createExportSchema.parse(await readJson(request));
    const filters = body.filters as LeadListParams;
    if (user.companyId) filters.company_id = user.companyId;

    const { job, processed } = await createLeadExportJob({
      actor: user.email,
      filters,
      requestedColumns: body.columns,
      includeInactive: body.include_inactive,
      format: normalizeExportFormat(body.format),
      delimiter: body.delimiter,
    });
    return ok(exportJobToApi(job), processed ? 201 : 202);
  } catch (err) {
    return handleApiError(err);
  }
}
