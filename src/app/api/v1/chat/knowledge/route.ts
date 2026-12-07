import { AppError } from "@/lib/errors";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { createKnowledgeEntry, listKnowledgeEntries } from "@/lib/chat/knowledge";
import { knowledgeCreateSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function entryToApi(e: Awaited<ReturnType<typeof listKnowledgeEntries>>[number]) {
  return {
    id: e.id,
    title: e.title,
    source_type: e.sourceType,
    url: e.url,
    content_preview: (e.content ?? "").slice(0, 300),
    content_length: (e.content ?? "").length,
    created_at: e.createdAt,
    updated_at: e.updatedAt,
  };
}

/** GET /api/v1/chat/knowledge */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const rows = await listKnowledgeEntries(companyId);
    return okList(rows.map(entryToApi), { page: 1, limit: rows.length || 1, total: rows.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/knowledge {title?, source_type, url?, content?} */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = knowledgeCreateSchema.parse(body);
    try {
      const created = await createKnowledgeEntry(companyId, {
        title: input.title,
        sourceType: input.source_type,
        url: input.url,
        content: input.content,
      });
      return ok(entryToApi(created), 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao ler a URL.";
      throw new AppError(422, "knowledge_ingest_failed", message);
    }
  } catch (err) {
    return handleApiError(err);
  }
}
