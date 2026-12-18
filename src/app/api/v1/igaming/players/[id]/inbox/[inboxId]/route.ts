import { handleApiError, ok } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { dismissInboxMessage, markInboxRead } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; inboxId: string }> };

/** POST /api/v1/igaming/players/:id/inbox/:inboxId/read — marca como lida. */
export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id, inboxId } = await params;
    const updated = await markInboxRead(ctx.companyId, id, inboxId);
    if (!updated) throw notFound("Mensagem da inbox");
    return ok({ id: inboxId, is_read: true });
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/players/:id/inbox/:inboxId/read-all — marca tudo como lido. */
export async function PUT(request: Request, { params }: Params) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const updated = await markInboxRead(ctx.companyId, id, "all");
    return ok({ marked_read: updated });
  } catch (err) { return handleApiError(err); }
}

/** DELETE /api/v1/igaming/players/:id/inbox/:inboxId — exclui (soft delete). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id, inboxId } = await params;
    const removed = await dismissInboxMessage(ctx.companyId, id, inboxId);
    if (!removed) throw notFound("Mensagem da inbox");
    return ok({ id: inboxId, deleted: true });
  } catch (err) { return handleApiError(err); }
}