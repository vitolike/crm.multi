import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { dispatchDue } from "@/lib/igaming/service";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel (fluid): cron retomável (runs vencidas, expirações, enrolls).
export const maxDuration = 300;

const schema = z.object({ limit: z.number().int().min(1).max(1000).default(100) }).optional();

/** POST /api/v1/igaming/dispatch {limit} — cron: runs vencidas, expirações, jornadas agendadas. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request).catch(() => ({} as Record<string, unknown>));
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = schema.parse(body ?? {});
    const r = await dispatchDue(ctx.companyId, actorOfIg(ctx), input?.limit ?? 100);
    return ok(r);
  } catch (err) { return handleApiError(err); }
}
