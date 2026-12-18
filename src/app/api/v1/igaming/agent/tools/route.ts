import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { AGENT_TOOLS } from "@/lib/igaming/agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/igaming/agent/tools — manifest no estilo MCP (spec 2.6):
 * ferramentas que agentes de IA podem invocar via POST /agent/invoke para
 * consultar métricas de campanha, resumir jogadores, rascunhar templates e
 * sugerir segmentos. Um servidor MCP (ex.: mcp-server do workspace) pode
 * expor estas rotas como tools para Claude/ChatGPT/etc. sem lógica própria.
 */
export async function GET(request: Request) {
  try {
    await igContext(request);
    return ok({
      tools: AGENT_TOOLS.map((t) => ({ ...t })),
      invoke: "POST /api/v1/igaming/agent/invoke {tool, args}",
    });
  } catch (err) { return handleApiError(err); }
}