import { NextResponse } from "next/server";
import { consumeShortLink } from "@/lib/igaming/short-links";
import { recordMessageInteraction } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/s/:code — short link rastreável de SMS (spec 2.4.2).
 *
 * Rota PÚBLICA (o destinatário do SMS não autentica): o código de 8 caracteres
 * é o segredo. Conta o clique (ig_short_links.clicks), registra a interação
 * CLICKED da mensagem (dedup de 5 min, mesmo contrato do track de e-mail) e
 * redireciona 302 para o destino original (http/https apenas).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const link = await consumeShortLink(String(code ?? "").trim());
  if (!link) {
    return NextResponse.json(
      { success: false, error: { code: "not_found", message: "Link curto inválido ou expirado." } },
      { status: 404 },
    );
  }
  await recordMessageInteraction(link.companyId, "sms-short-link", {
    messageId: link.messageId,
    playerId: link.playerId,
    action: "clicked",
    meta: { via: "short_link" },
  }).catch(() => undefined);
  return NextResponse.redirect(link.targetUrl, 302);
}