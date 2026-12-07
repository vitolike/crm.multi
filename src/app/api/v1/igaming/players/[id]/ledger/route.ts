import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igLedgerEntries } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { getPlayer, num } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/players/:id/ledger?account=&limit= — ledger imutável do jogador. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    await getPlayer(companyId, id);
    const url = new URL(request.url);
    const account = url.searchParams.get("account");
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
    const rows = await db.select().from(igLedgerEntries)
      .where(and(eq(igLedgerEntries.companyId, companyId), eq(igLedgerEntries.playerId, id),
        ...(account ? [eq(igLedgerEntries.account, account)] : [])))
      .orderBy(desc(igLedgerEntries.createdAt)).limit(limit);
    return ok(rows.map((r) => ({
      id: r.id, account: r.account, amount: num(r.amount), balance_after: r.balanceAfter ? num(r.balanceAfter) : null,
      reference_type: r.referenceType, reference_id: r.referenceId,
      idempotency_key: r.idempotencyKey, meta: r.meta, created_at: r.createdAt,
    })));
  } catch (err) { return handleApiError(err); }
}
