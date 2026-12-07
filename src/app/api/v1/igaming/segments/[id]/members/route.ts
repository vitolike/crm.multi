import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { evaluateSegmentMembers } from "@/lib/igaming/engagement";
import { getPlayer, listPlayers } from "@/lib/igaming/core";
import { playerToApi } from "@/lib/igaming/service";
import { getSegmentRow } from "@/lib/igaming/serializers";

/** GET /api/v1/igaming/segments/:id/members — membros atuais (dinâmico reavalia). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    const seg = await getSegmentRow(companyId, id);
    const memberIds = seg.isDynamic
      ? (await evaluateSegmentMembers(companyId, seg.definition)).memberIds
      : (seg.memberPlayerIds ?? []);
    const all = new Map((await listPlayers(companyId, 5000)).map((p) => [p.id, p]));
    const rows = [];
    for (const pid of memberIds.slice(0, 500)) {
      const p = all.get(pid) ?? (await getPlayer(companyId, pid).catch(() => null));
      if (p) rows.push(playerToApi(p));
    }
    return ok({ segment_id: id, is_dynamic: seg.isDynamic, member_count: memberIds.length, members: rows });
  } catch (err) { return handleApiError(err); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
