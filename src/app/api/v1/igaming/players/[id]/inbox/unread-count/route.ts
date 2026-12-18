import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getPlayer, inboxUnreadCount } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/players/:id/inbox/unread-count — badge de não lidas. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getPlayer(companyId, id);
    return ok({ unread_count: await inboxUnreadCount(companyId, id) });
  } catch (err) { return handleApiError(err); }
}