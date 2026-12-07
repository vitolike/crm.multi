import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/current-user";
import { db } from "@/db/client";
import { wizardEvents } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/wizard-events — coleta fire-and-forget do funil dos wizards.
 * Autenticada pela sessao do painel (cookie). Nunca bloqueia a UX:
 * payload invalido/sem sessao/sem tabela retorna erro discreto e o cliente ignora.
 */
const wizardEventSchema = z.object({
  event: z.enum(["started", "step_completed", "step_error", "submit_failed", "submitted", "abandoned"]),
  session_id: z.string().trim().min(8).max(64),
  form_id: z.string().trim().min(1).max(64),
  step_id: z.string().trim().max(64).nullable().optional(),
  step_index: z.coerce.number().int().min(0).max(30).nullable().optional(),
  fields: z.array(z.string().trim().max(64)).max(20).optional().default([]),
  duration_ms: z.coerce.number().int().min(0).max(86_400_000).nullable().optional(),
  reason: z.enum(["cancel", "pagehide", "unmount"]).nullable().optional(),
  resumed: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ success: false, error: { code: "unauthorized", message: "Sessão inválida." } }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: { code: "invalid_json", message: "JSON inválido." } }, { status: 400 });
  }

  const parsed = wizardEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: { code: "validation", message: "Evento inválido." } }, { status: 422 });
  }

  const e = parsed.data;
  try {
    await db.insert(wizardEvents).values({
      sessionId: e.session_id,
      userId: user.id,
      formId: e.form_id,
      event: e.event,
      stepId: e.step_id ?? null,
      stepIndex: e.step_index ?? null,
      fields: e.fields,
      durationMs: e.duration_ms ?? null,
      reason: e.reason ?? null,
      resumed: e.resumed,
    });
  } catch (err) {
    // Tabela ausente (migration 0007 nao aplicada) ou banco fora: telemetria nao quebra nada.
    console.warn("[wizard-events] insert ignorado:", err instanceof Error ? err.message : err);
  }

  return NextResponse.json({ success: true }, { status: 202 });
}
