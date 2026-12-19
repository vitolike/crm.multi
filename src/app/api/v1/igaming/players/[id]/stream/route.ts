import { and, desc, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { igInboxMessages } from "@/db/schema";
import { handleApiError } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getPlayer } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): SSE conta a janela inteira de invocação (teto 300s no
// Hobby); o EventSource do cliente reconecta sozinho ao cair.
export const maxDuration = 300;

/**
 * GET /api/v1/igaming/players/:id/stream — SSE de pop-ups/inbox em tempo real
 * (spec 2.4.4): o front do jogador mantém esta conexão e recebe cada nova
 * mensagem popup/inbox (polling de 1s no Postgres, emite só novidades).
 * Substitui o WebSocket da spec em ambiente serverless (mesma decisão do
 * SSE de torneios). Eventos: `data: {json}` com a mensagem criada.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getPlayer(companyId, id);
    const encoder = new TextEncoder();
    let lastId: Date | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream({
      async start(controller) {
        const tick = async () => {
          try {
            const rows = await db.select().from(igInboxMessages)
              .where(and(
                eq(igInboxMessages.companyId, companyId),
                eq(igInboxMessages.playerId, id),
                eq(igInboxMessages.isDismissed, false),
                ...(lastId ? [gt(igInboxMessages.createdAt, lastId)] : []),
              ))
              .orderBy(desc(igInboxMessages.createdAt)).limit(10);
            for (const row of rows.reverse()) {
              lastId = row.createdAt;
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({
                id: row.id, channel: row.channel, title: row.title, body_html: row.body,
                cta_url: row.ctaUrl || null, cta_label: row.ctaLabel || null,
                // spec 2.4.4: posicionamento, temporizador e imagem do pop-up
                position: row.position, timer_seconds: row.timerSeconds, image_url: row.imageUrl || null,
                created_at: row.createdAt,
              })}\n\n`));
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