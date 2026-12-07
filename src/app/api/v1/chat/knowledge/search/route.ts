import { z } from "zod";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { searchKnowledge } from "@/lib/chat/knowledge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ query: z.string().trim().min(1).max(500) });

/** POST /api/v1/chat/knowledge/search {query} → trechos relevantes (teste de RAG). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const { query } = schema.parse(body);
    const hits = await searchKnowledge(companyId, query, 10);
    return ok({ hits });
  } catch (err) {
    return handleApiError(err);
  }
}
