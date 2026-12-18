import { handleApiError, ok } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { markInboxRead } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/players/:id/inbox/:inboxId/read — marca como lida. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; inboxId: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id, inboxId } = await params;
    const updated = await markInboxRead(ctx.companyId, id, inboxId);
    if (!updated) throw notFound("Mensagem da inbox");
    return ok({ id: inboxId, is_read: true });
  } catch (err) { return handleApiError(err); }
}