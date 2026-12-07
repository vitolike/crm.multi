import { z } from "zod";
import { fail, handleApiError, ok, readJson } from "@/lib/api-response";
import { getCurrentUser } from "@/lib/current-user";
import {
  createLeadImport,
  importJobToApi,
  listLeadImports,
} from "@/lib/lead-io-service";
import { DEDUP_KEY_STRATEGIES, type DedupKeyStrategy } from "@/lib/leads-io";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createImportSchema = z.object({
  company_id: z.string().uuid(),
  niche_id: z.string().uuid(),
  format: z.string().trim().min(1).max(40).default("csv"),
  filename: z.string().trim().max(500).nullable().optional(),
  file_hash: z.string().trim().max(128).nullable().optional(),
  mapping: z.record(z.string()).optional().default({}),
  dedup_key: z
    .enum(DEDUP_KEY_STRATEGIES as unknown as [string, ...string[]])
    .optional()
    .default("auto"),
  dedup_action: z.enum(["skip", "update", "create"]).optional().default("update"),
  rows: z.array(z.record(z.unknown())).min(1).max(100000),
});

/**
 * POST /api/imports (sessao do painel, nao-viewer)
 * Cria o job com as linhas ja mapeadas pelo wizard; o processamento roda em
 * chunks via POST /api/imports/:id/dispatch (retomavel).
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return fail(401, "unauthorized", "Sessao invalida.");
    if (user.role === "viewer") return fail(403, "forbidden", "Seu perfil nao pode importar leads.");
    const body = createImportSchema.parse(await readJson(request));
    if (user.companyId && user.companyId !== body.company_id) {
      return fail(403, "forbidden", "Voce so pode importar para a sua empresa.");
    }
    const job = await createLeadImport({
      companyId: body.company_id,
      nicheId: body.niche_id,
      actor: user.email,
      format: body.format,
      filename: body.filename,
      fileHash: body.file_hash,
      mapping: body.mapping,
      dedupKey: body.dedup_key as DedupKeyStrategy,
      dedupAction: body.dedup_action,
      rows: body.rows,
    });
    return ok(importJobToApi(job), 201);
  } catch (err) {
    return handleApiError(err);
  }
}

/** GET /api/imports?company_id= — historico recente (auditoria). */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return fail(401, "unauthorized", "Sessao invalida.");
    const url = new URL(request.url);
    const companyId = user.companyId || url.searchParams.get("company_id") || undefined;
    const jobs = await listLeadImports(companyId, 30);
    return ok(jobs.map(importJobToApi));
  } catch (err) {
    return handleApiError(err);
  }
}
