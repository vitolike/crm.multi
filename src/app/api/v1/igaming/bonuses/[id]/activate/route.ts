import { handleApiError, ok } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { setBonusStatus } from "@/lib/igaming/core";
import { bonusToApi, getBonusRow } from "@/lib/igaming/serializers";

/** POST /api/v1/igaming/bonuses/:id/activate — issued → activated (wagering avança nos bets). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await igContext(request);
    assertCanWriteIg(ctx);
    const { id } = await params;
    await getBonusRow(ctx.companyId, id);
    const row = await setBonusStatus(ctx.companyId, actorOfIg(ctx), id, "activated");
    return ok(bonusToApi(row));
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
