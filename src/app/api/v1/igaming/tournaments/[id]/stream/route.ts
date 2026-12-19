import { handleApiError } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { tournamentLeaderboard } from "@/lib/igaming/engagement";
import { getTournamentRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): SSE conta a janela inteira de invocação (teto 300s no
// Hobby); o EventSource do cliente reconecta sozinho ao cair.
export const maxDuration = 300;

/**
 * GET /api/v1/igaming/tournaments/:id/stream — SSE do leaderboard (polling 1s
 * no Postgres; emite só quando o top 100 muda). Use o REST para snapshot.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getTournamentRow(companyId, id);
    const encoder = new TextEncoder();
    let last = "";
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream({
      async start(controller) {
        const tick = async () => {
          try {
            const { rows } = await tournamentLeaderboard(companyId, id, 100);
            const payload = JSON.stringify(rows);
            if (payload !== last) {
              last = payload;
              controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
            }
          } catch {
            /* stream encerrando */
          }
        };
        await tick();
        timer = setInterval(tick, 1000);
      },
      cancel() {
        if (timer) clearInterval(timer);
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) { return handleApiError(err); }
}
