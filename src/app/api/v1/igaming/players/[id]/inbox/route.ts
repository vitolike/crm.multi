import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getPlayer, inboxUnreadCount, listPlayerInbox } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inboxToApi = (r: Awaited<ReturnType<typeof listPlayerInbox>>[number]) => ({
  id: r.id, message_id: r.messageId, channel: r.channel, title: r.title,
  body_html: r.body, cta_url: r.ctaUrl || null, cta_label: r.ctaLabel || null,
  position: r.position, timer_seconds: r.timerSeconds, image_url: r.imageUrl || null,
  is_read: r.isRead, read_at: r.readAt, expires_at: r.expiresAt,
  meta: r.meta, created_at: r.createdAt,
});

/**
 * GET /api/v1/igaming/players/:id/inbox?status=unread|read|all&limit=20&before=ISO
 * Caixa de Entrada integrada do jogador (spec 2.4.5 / 4.2): mensagens
 * persistentes dos canais popup/inbox, com badge de não lidas.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getPlayer(companyId, id);
    const url = new URL(request.url);
    const status = (url.searchParams.get("status") ?? "all") as "unread" | "read" | "all";
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
    const beforeRaw = url.searchParams.get("before");
    const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw) : null;
    const rows = await listPlayerInbox(companyId, id, {
      status: ["unread", "read", "all"].includes(status) ? status : "all",
      limit, before,
    });
    return ok({
      data: rows.map(inboxToApi),
      unread_count: await inboxUnreadCount(companyId, id),
    });
  } catch (err) { return handleApiError(err); }
}