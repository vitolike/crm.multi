import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { igMessages } from "@/db/schema";
import { recordMessageInteraction } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/igaming/track/:messageId/click?to=<url> — link wrapping
 * (spec 2.4.1): registra o clique (CLICKED, dedup 5min) e redireciona
 * (302) para o destino original. Apenas http(s); destino ausente/inválido
 * responde 400. Rota pública pelo mesmo motivo do pixel de abertura.
 */
export async function GET(request: Request, { params }: { params: Promise<{ messageId: string }> }) {
  try {
    const { messageId } = await params;
    const url = new URL(request.url);
    const to = url.searchParams.get("to") ?? "";
    let target: URL;
    try { target = new URL(to); } catch {
      return NextResponse.json({ success: false, error: { code: "invalid_target", message: "Parâmetro 'to' ausente ou inválido." } }, { status: 400 });
    }
    if (!["http:", "https:"].includes(target.protocol)) {
      return NextResponse.json({ success: false, error: { code: "invalid_target", message: "Apenas http(s)." } }, { status: 400 });
    }
    const [msg] = await db.select({ id: igMessages.id, companyId: igMessages.companyId, playerId: igMessages.playerId })
      .from(igMessages)
      .where(and(eq(igMessages.id, messageId))).limit(1);
    if (msg) {
      await recordMessageInteraction(msg.companyId, "email-tracking", {
        messageId: msg.id, playerId: msg.playerId, action: "clicked",
        meta: { target: target.toString().slice(0, 500) },
      }).catch(() => undefined);
    }
    return NextResponse.redirect(target.toString(), 302);
  } catch {
    return NextResponse.json({ success: false, error: { code: "internal_error", message: "Erro interno." } }, { status: 500 });
  }
}