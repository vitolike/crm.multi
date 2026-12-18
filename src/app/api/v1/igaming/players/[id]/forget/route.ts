import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { anonymizePlayerData } from "@/lib/igaming/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/igaming/players/:id/forget — Right to be Forgotten
 * (LGPD/GDPR, spec 5.3): anonimiza PII do jogador e do lead vinculado,
 * apaga a inbox persistente e coloca o jogador em autoexclusão permanente.
 * Ledger/event store são mantidos sem PII de contato (integridade
 * financeira) — limitação documentada em docs/igaming-architecture.md.
 * Operação irreversível.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    const result = await anonymizePlayerData(ctx.companyId, actorOfIg(ctx), id);
    return ok(result);
  } catch (err) { return handleApiError(err); }
}