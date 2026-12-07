import { leads } from "@/db/schema";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { findPlayerByExternal, getPlayer, renderForPlayer } from "@/lib/igaming/core";
import { notFound } from "@/lib/errors";
import { templateRenderSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/igaming/templates/render-preview — renderiza com variáveis do jogador (sem enviar). */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = templateRenderSchema.parse(body);
    const player = input.player_id
      ? await getPlayer(ctx.companyId, input.player_id)
      : input.external_player_id ? await findPlayerByExternal(ctx.companyId, input.external_player_id) : null;
    if (!player) throw notFound("Jogador (informe player_id ou external_player_id)");
    const lead = player.leadId ? (await db.select().from(leads).where(eq(leads.id, player.leadId)).limit(1))[0] ?? null : null;
    const r = await renderForPlayer(ctx.companyId, player, lead, {
      channel: input.channel, templateKey: input.template_key, subject: input.subject, body: input.body,
    });
    return ok(r);
  } catch (err) { return handleApiError(err); }
}
