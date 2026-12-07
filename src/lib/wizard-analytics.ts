"use client";

/**
 * Telemetria do funil dos wizards (fire-and-forget, nunca bloqueia a UX).
 *
 * Eventos: started · step_completed · step_error · submit_failed · submitted · abandoned
 * Privacidade: trafegam apenas form_id, etapa, NOMES de campos com erro,
 * durações e motivo de abandono — nunca valores digitados.
 */

export type WizardEventName =
  | "started"
  | "step_completed"
  | "step_error"
  | "submit_failed"
  | "submitted"
  | "abandoned";

export type WizardAbandonReason = "cancel" | "pagehide" | "unmount";

export interface WizardEventInput {
  event: WizardEventName;
  sessionId: string;
  formId: string;
  stepId?: string | null;
  stepIndex?: number | null;
  /** Apenas nomes de campos (ex.: ["cpf"]). */
  fields?: string[];
  durationMs?: number | null;
  reason?: WizardAbandonReason | null;
  resumed?: boolean;
}

export function createWizardSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch {
    /* cai para o fallback */
  }
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Envia o evento sem bloquear nem quebrar o formulario (falhas sao engolidas). */
export function trackWizardEvent(input: WizardEventInput): void {
  try {
    if (typeof window === "undefined") return;
    const body = JSON.stringify({
      event: input.event,
      session_id: input.sessionId,
      form_id: input.formId,
      step_id: input.stepId ?? null,
      step_index: input.stepIndex ?? null,
      fields: (input.fields ?? []).slice(0, 20).map((f) => String(f).slice(0, 64)),
      duration_ms:
        input.durationMs == null ? null : Math.max(0, Math.min(Math.round(input.durationMs), 86_400_000)),
      reason: input.reason ?? null,
      resumed: Boolean(input.resumed),
    });
    if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
      const ok = navigator.sendBeacon("/api/wizard-events", new Blob([body], { type: "application/json" }));
      if (ok) return;
    }
    void fetch("/api/wizard-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* telemetria nunca quebra o cadastro */
  }
}
