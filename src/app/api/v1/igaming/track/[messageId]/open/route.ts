import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { igMessages } from "@/db/schema";
import { recordMessageInteraction } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Pixel 1×1 transparente (GIF) — o cliente de e-mail o busca ao abrir a mensagem.
const GIF_1X1 = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

/**
 * GET /api/v1/igaming/track/:messageId/open — pixel de abertura (spec 2.4.1).
 * Rota PÚBLICA de propósito (clients de e-mail não autenticam): o token é o
 * UUID da mensagem (inevadiável adivinhação) e a resposta é apenas o pixel;
 * a interação é registrada como OPENED com dedup de 5 minutos.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ messageId: string }> }) {
  try {
    const { messageId } = await params;
    const [msg] = await db.select({ id: igMessages.id, companyId: igMessages.companyId, playerId: igMessages.playerId })
      .from(igMessages)
      .where(and(eq(igMessages.id, messageId))).limit(1);
    if (msg) {
      await recordMessageInteraction(msg.companyId, "email-tracking", {
        messageId: msg.id, playerId: msg.playerId, action: "opened",
      }).catch(() => undefined);
    }
    return new Response(GIF_1X1, {
      headers: {
        "Content-Type": "image/gif",
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        "Content-Length": String(GIF_1X1.length),
      },
    });
  } catch {
    // nunca falha para o cliente de e-mail: devolve o pixel mesmo assim
    return new Response(GIF_1X1, {
      headers: { "Content-Type": "image/gif", "Cache-Control": "no-store" },
    });
  }
}