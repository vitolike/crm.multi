"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Loader2, Save, TriangleAlert } from "lucide-react";
import { createWizardSessionId, trackWizardEvent, type WizardAbandonReason, type WizardEventName } from "@/lib/wizard-analytics";

export interface WizardStepDef {
  id: string;
  title: string;
  description?: string;
  /** Etapa pode ser pulada sem preencher nada. */
  optional?: boolean;
}

export type WizardFieldErrors = Record<string, string>;

const WizardErrorsContext = createContext<WizardFieldErrors>({});

export function useWizardFieldErrors(): WizardFieldErrors {
  return useContext(WizardErrorsContext);
}

/** Mensagem de erro ligada ao campo (id estavel para aria-describedby). */
export function FieldError({ name }: { name: string }) {
  const errors = useContext(WizardErrorsContext);
  const msg = errors[name];
  if (!msg) return null;
  return (
    <p id={`wizard-err-${name}`} role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs text-red-300">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{msg}</span>
    </p>
  );
}

/** Texto de ajuda/contexto sob o campo (o "por que" pedimos este dado). */
export function FieldHelp({ children }: { children: ReactNode }) {
  return <p className="mt-1 text-xs text-zinc-500">{children}</p>;
}

/** Legenda padrao de obrigatoriedade. */
export function RequiredLegend() {
  return (
    <p className="text-xs text-zinc-500" aria-hidden="true">
      <span className="text-red-300">*</span> campos obrigatórios
    </p>
  );
}

interface WizardShellProps {
  steps: WizardStepDef[];
  /** Um painel por etapa, na mesma ordem de `steps`. Todos ficam montados (envio unico). */
  children: ReactNode;
  /** Server Action do envio final (form action). Sem action, o shell nao renderiza <form>. */
  action?: string | ((formData: FormData) => void | Promise<void>);
  /** Valida a etapa atual a partir do FormData vivo; retorna erros por campo. */
  validateStep?: (stepId: string, form: HTMLFormElement) => Promise<WizardFieldErrors> | WizardFieldErrors;
  /** Valida tudo antes do envio (padrao: validateStep em sequência). */
  validateAll?: (form: HTMLFormElement) => Promise<WizardFieldErrors> | WizardFieldErrors;
  /** Mapa campo -> etapa (para voltar a etapa do primeiro erro no envio final). */
  fieldStepMap?: Record<string, string>;
  /** Erros vindos da Server Action (fieldErrors) apos um envio recusado. */
  serverErrors?: WizardFieldErrors;
  /** Erro global da Server Action (para o evento submit_failed). */
  submitError?: string;
  /** Identificador do formulario no funil de eventos (ex.: "lead"). Sem ele, nao ha telemetria. */
  analyticsFormId?: string;
  initialStep?: number;
  submitLabel: string;
  pending?: boolean;
  pendingLabel?: string;
  cancelHref?: string;
  /** Indicador de auto-save (ex.: "Salvo as 14:32"). */
  draftIndicator?: ReactNode;
  /** Botao manual "Salvar rascunho" (alem do auto-save). */
  onSaveDraft?: () => void;
  onStepChange?: (index: number, stepId: string) => void;
  /** Chamado apos a validacao final, antes do envio real (ex.: limpar rascunho). */
  onSubmitConfirmed?: () => void;
  /**
   * Envio sem Server Action (fluxos fetch-based, ex.: importacao em lotes):
   * o shell renderiza um <form> proprio, valida tudo e chama isto ao confirmar
   * (o evento `submitted` e registrado antes da chamada).
   */
  onFinalSubmit?: () => void | Promise<void>;
  /** Ref externa do <form> (rascunho, snapshot da revisao). */
  formRef?: RefObject<HTMLFormElement | null>;
  className?: string;
}

export function WizardShell({
  steps,
  children,
  action,
  validateStep,
  validateAll,
  fieldStepMap,
  serverErrors,
  submitError,
  analyticsFormId,
  initialStep,
  submitLabel,
  pending,
  pendingLabel = "Salvando…",
  cancelHref,
  draftIndicator,
  onSaveDraft,
  onStepChange,
  onSubmitConfirmed,
  onFinalSubmit,
  formRef: externalRef,
  className,
}: WizardShellProps) {
  const router = useRouter();
  const [idx, setIdx] = useState(() => Math.min(Math.max(initialStep ?? 0, 0), Math.max(steps.length - 1, 0)));
  const [errors, setErrors] = useState<WizardFieldErrors>({});
  const [validating, setValidating] = useState(false);
  const [direction, setDirection] = useState<"next" | "back">("next");
  const [dismissedServerKey, setDismissedServerKey] = useState<string | null>(null);
  const serverKey = serverErrors ? JSON.stringify(serverErrors) : "";
  const mergedErrors: WizardFieldErrors =
    serverErrors && dismissedServerKey !== serverKey ? { ...serverErrors, ...errors } : errors;

  // Erro do servidor: salta para a etapa do primeiro campo invalido.
  useEffect(() => {
    if (!serverErrors || dismissedServerKey === serverKey || !Object.keys(serverErrors).length) return;
    const firstField = Object.keys(serverErrors)[0];
    const targetStepId = fieldStepMap?.[firstField];
    const targetIdx = targetStepId ? steps.findIndex((s) => s.id === targetStepId) : -1;
    if (targetIdx >= 0 && targetIdx !== idx) {
      navigatedRef.current = true;
      setIdx(targetIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey]);
  const internalRef = useRef<HTMLFormElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const confirmedRef = useRef(false);
  const navigatedRef = useRef(false);
  const appliedInitialRef = useRef(false);
  const busy = validating || Boolean(pending);

  /* ------------------------------------------------------ telemetria (funil) */
  const analyticsRef = useRef<{
    sessionId: string;
    startedAt: number;
    stepEnteredAt: number;
    startedSent: boolean;
    interacted: boolean;
    done: boolean;
    abandonedSent: boolean;
  } | null>(null);
  if (analyticsFormId && !analyticsRef.current) {
    analyticsRef.current = {
      sessionId: createWizardSessionId(),
      startedAt: Date.now(),
      stepEnteredAt: Date.now(),
      startedSent: false,
      interacted: false,
      done: false,
      abandonedSent: false,
    };
  }
  const idxRef = useRef(idx);
  useEffect(() => {
    idxRef.current = idx;
  }, [idx]);
  const stepsRef = useRef(steps);
  useEffect(() => {
    stepsRef.current = steps;
  }, [steps]);

  const track = useCallback(
    (event: WizardEventName, extra?: { stepId?: string | null; stepIndex?: number | null; fields?: string[]; durationMs?: number | null; reason?: WizardAbandonReason | null; resumed?: boolean }) => {
      const a = analyticsRef.current;
      if (!a || !analyticsFormId) return;
      // started preguicoso: so na primeira interacao/evento real (evita sessoes
      // fantasmas de wizards montados mas nunca usados, ex.: edicoes colapsadas).
      if (event !== "started" && !a.startedSent) {
        a.startedSent = true;
        trackWizardEvent({
          event: "started",
          sessionId: a.sessionId,
          formId: analyticsFormId,
          stepIndex: extra?.stepIndex ?? idxRef.current,
          resumed: (initialStep ?? 0) > 0,
        });
      }
      trackWizardEvent({ event, sessionId: a.sessionId, formId: analyticsFormId, ...extra });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [analyticsFormId, initialStep],
  );

  const trackAbandoned = useCallback(
    (reason: WizardAbandonReason) => {
      const a = analyticsRef.current;
      if (!a || a.done || a.abandonedSent) return;
      // Nunca interagiu (formulario montado mas nao usado): nao conta como abandono.
      if (!a.startedSent && !a.interacted) return;
      a.abandonedSent = true;
      track("abandoned", {
        stepId: stepsRef.current[idxRef.current]?.id ?? null,
        stepIndex: idxRef.current,
        durationMs: Date.now() - a.startedAt,
        reason,
      });
    },
    [track],
  );

  // abandoned ao fechar/esconder a aba ou desmontar (navegacao SPA) sem concluir
  useEffect(() => {
    const onHide = () => trackAbandoned("pagehide");
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      trackAbandoned("unmount");
    };
  }, [trackAbandoned]);

  // submit_failed: pending true -> false com erro do servidor presente
  const prevPendingRef = useRef(false);
  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = Boolean(pending);
    if (!prev || pending) return;
    const fields =
      serverErrors && Object.keys(serverErrors).length ? Object.keys(serverErrors) : submitError ? ["_submit"] : [];
    if (fields.length) {
      track("submit_failed", { fields, stepId: stepsRef.current[idxRef.current]?.id ?? null, stepIndex: idxRef.current });
    }
  }, [pending, serverErrors, submitError, track]);

  const formRef = useCallback(
    (el: HTMLFormElement | null) => {
      internalRef.current = el;
      if (externalRef) (externalRef as { current: HTMLFormElement | null }).current = el;
    },
    [externalRef],
  );

  const getForm = () => internalRef.current;

  const panels = Array.isArray(children) ? children : [children];
  const step = steps[idx];
  const isLast = idx === steps.length - 1;

  // Restauracao de etapa vinda do rascunho (chega apos a montagem).
  useEffect(() => {
    if (appliedInitialRef.current || navigatedRef.current || initialStep == null) return;
    appliedInitialRef.current = true;
    const target = Math.min(Math.max(initialStep, 0), steps.length - 1);
    if (target !== idx) setIdx(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStep]);

  useEffect(() => {
    onStepChange?.(idx, steps[idx]?.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx]);

  // Foco no titulo da etapa a cada navegacao (leitor de tela + teclado).
  useEffect(() => {
    if (!navigatedRef.current) return;
    headingRef.current?.focus();
  }, [idx]);

  const focusFirstError = useCallback((errs: WizardFieldErrors) => {
    const firstField = Object.keys(errs)[0];
    if (!firstField) return;
    const form = getForm();
    const el = form?.querySelector<HTMLElement>(`[name="${CSS.escape(firstField)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }, []);

  const runValidateStep = useCallback(
    async (stepId: string): Promise<WizardFieldErrors> => {
      const form = getForm();
      if (!form || !validateStep) return {};
      setValidating(true);
      try {
        return await validateStep(stepId, form);
      } finally {
        setValidating(false);
      }
    },
    [validateStep],
  );

  const goTo = useCallback(
    (target: number) => {
      const clamped = Math.min(Math.max(target, 0), steps.length - 1);
      navigatedRef.current = true;
      if (analyticsRef.current) analyticsRef.current.stepEnteredAt = Date.now();
      setDismissedServerKey(serverKey || null);
      setDirection(clamped >= idx ? "next" : "back");
      setIdx(clamped);
    },
    [idx, steps.length],
  );

  const next = useCallback(async () => {
    if (busy || isLast) return;
    const errs = await runValidateStep(steps[idx].id);
    if (Object.keys(errs).length) {
      track("step_error", { fields: Object.keys(errs), stepId: steps[idx].id, stepIndex: idx });
      setErrors(errs);
      focusFirstError(errs);
      return;
    }
    if (analyticsRef.current) {
      track("step_completed", {
        stepId: steps[idx].id,
        stepIndex: idx,
        durationMs: Date.now() - analyticsRef.current.stepEnteredAt,
      });
    }
    setErrors({});
    goTo(idx + 1);
  }, [busy, idx, isLast, steps, runValidateStep, goTo, focusFirstError, track]);

  const back = useCallback(() => {
    if (busy) return;
    setErrors({});
    goTo(idx - 1);
  }, [busy, idx, goTo]);

  const tryCancel = useCallback(() => {
    const form = getForm();
    let dirty = false;
    if (form) {
      const fd = new FormData(form);
      fd.forEach((v, k) => {
        if (typeof v === "string" && v.trim() !== "" && !k.startsWith("_")) dirty = true;
      });
    }
    if (dirty && !window.confirm("Descartar o que você preencheu e sair? O rascunho salvo neste navegador também será apagado ao confirmar o envio — para apenas sair, use “Salvar rascunho”.")) {
      return;
    }
    trackAbandoned("cancel");
    if (cancelHref) router.push(cancelHref);
    else router.back();
  }, [cancelHref, router, trackAbandoned]);

  /** Valida todas as etapas; em erro, salta para a etapa do 1o campo e retorna false. */
  const runFinalValidation = async (form: HTMLFormElement): Promise<boolean> => {
    let errs: WizardFieldErrors = {};
    setValidating(true);
    try {
      if (validateAll) {
        errs = await validateAll(form);
      } else if (validateStep) {
        for (const s of steps) {
          const stepErrs = await validateStep(s.id, form);
          if (Object.keys(stepErrs).length) {
            errs = stepErrs;
            break;
          }
        }
      }
    } finally {
      setValidating(false);
    }
    if (Object.keys(errs).length) {
      track("step_error", {
        fields: Object.keys(errs),
        stepId: fieldStepMap?.[Object.keys(errs)[0]] ?? steps[idx]?.id ?? null,
        stepIndex: idx,
      });
      setErrors(errs);
      const firstField = Object.keys(errs)[0];
      const targetStepId = firstField ? fieldStepMap?.[firstField] : undefined;
      const targetIdx = targetStepId ? steps.findIndex((s) => s.id === targetStepId) : -1;
      if (targetIdx >= 0) goTo(targetIdx);
      // Pequeno atraso para a etapa montar antes de focar o campo.
      setTimeout(() => focusFirstError(errs), 60);
      return false;
    }
    setErrors({});
    return true;
  };

  const markSubmitted = () => {
    if (analyticsRef.current && !analyticsRef.current.done) {
      analyticsRef.current.done = true;
      track("submitted", {
        stepId: steps[idx]?.id ?? null,
        stepIndex: idx,
        durationMs: Date.now() - analyticsRef.current.startedAt,
      });
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    if (confirmedRef.current) return; // segundo passe: envia de verdade para a Server Action
    e.preventDefault();
    if (busy) return;
    const form = getForm();
    if (!form) return;
    if (!(await runFinalValidation(form))) return;
    confirmedRef.current = true;
    markSubmitted();
    onSubmitConfirmed?.();
    form.requestSubmit();
  };

  const handleFinalSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || !onFinalSubmit) return;
    const form = getForm();
    if (!form) return;
    if (!(await runFinalValidation(form))) return;
    confirmedRef.current = true;
    markSubmitted();
    onSubmitConfirmed?.();
    await onFinalSubmit();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        e.preventDefault();
        tryCancel();
      }
      return;
    }
    if (e.key !== "Enter" || isLast) return;
    const target = e.target as HTMLElement;
    if (target.tagName !== "INPUT") return;
    const type = (target as HTMLInputElement).type;
    if (["checkbox", "radio", "file", "submit", "button", "hidden"].includes(type)) return;
    e.preventDefault();
    void next();
  };

  const header = (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-zinc-400">
            Etapa {idx + 1} de {steps.length}
            {step?.optional ? " · opcional" : ""}
          </p>
          <RequiredLegend />
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={idx + 1}
          aria-label={`Progresso: etapa ${idx + 1} de ${steps.length}`}
        >
          <div
            className="h-full rounded-full bg-[#0a84ff] transition-[width] duration-300"
            style={{ width: `${steps.length <= 1 ? 100 : (idx / (steps.length - 1)) * 100}%` }}
          />
        </div>
        <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Etapas do cadastro">
          {steps.map((s, i) => {
            const state = i < idx ? "done" : i === idx ? "current" : "todo";
            return (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={i >= idx}
                  onClick={() => goTo(i)}
                  aria-current={state === "current" ? "step" : undefined}
                  className={`inline-flex items-center gap-1.5 text-xs ${
                    state === "current"
                      ? "font-semibold text-zinc-50"
                      : state === "done"
                        ? "text-emerald-300 hover:underline"
                        : "cursor-default text-zinc-500"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                      state === "done"
                        ? "bg-emerald-400/20 text-emerald-200"
                        : state === "current"
                          ? "bg-[#0a84ff] text-white"
                          : "bg-white/[0.07] text-zinc-400"
                    }`}
                  >
                    {state === "done" ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
                  </span>
                  <span className="hidden sm:inline">{s.title}</span>
                  <span className="sm:hidden">{state === "current" ? s.title : ""}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-base font-bold text-zinc-50 outline-none">
          {step?.title}
        </h2>
        {step?.description && <p className="mt-1 text-sm text-zinc-400">{step.description}</p>}
      </div>
      {Object.keys(mergedErrors).length > 0 && (
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          <p className="font-semibold">Falta corrigir {Object.keys(mergedErrors).length} {Object.keys(mergedErrors).length === 1 ? "campo" : "campos"} nesta etapa:</p>
          <ul className="mt-1 list-inside list-disc">
            {Object.entries(mergedErrors).map(([field, msg]) => (
              <li key={field}>{msg}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  const footer = (
    <div className="mt-6 flex flex-col-reverse gap-3 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={tryCancel} className="btn-ghost-native" disabled={busy}>
          Cancelar
        </button>
        {onSaveDraft && (
          <button type="button" onClick={onSaveDraft} className="btn-ghost-native" disabled={busy}>
            <Save className="h-4 w-4" aria-hidden /> Salvar rascunho
          </button>
        )}
        {draftIndicator}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {!isLast && idx > 0 && (
          <button type="button" onClick={back} className="btn-ghost-native" disabled={busy}>
            <ChevronLeft className="h-4 w-4" aria-hidden /> Voltar
          </button>
        )}
        {!isLast ? (
          <button type="button" onClick={() => void next()} className="btn-primary-native" disabled={busy}>
            {validating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Verificando…
              </>
            ) : (
              <>
                Próximo <ChevronRight className="h-4 w-4" aria-hidden />
              </>
            )}
          </button>
        ) : (
          <button type="submit" className="btn-primary-native" disabled={busy}>
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {pendingLabel}
              </>
            ) : (
              submitLabel
            )}
          </button>
        )}
      </div>
    </div>
  );

  const body = (
    <WizardErrorsContext.Provider value={mergedErrors}>
      {header}
      <div className="mt-5 space-y-4">
        {panels.map((panel, i) => (
          <section
            key={steps[i]?.id ?? i}
            hidden={i !== idx}
            aria-hidden={i !== idx}
            aria-label={steps[i]?.title}
            data-wizard-step={steps[i]?.id}
            className={i === idx ? "wizard-step-enter" : undefined}
            data-direction={direction}
          >
            {panel}
          </section>
        ))}
      </div>
      {footer}
    </WizardErrorsContext.Provider>
  );

  if (!action && !onFinalSubmit) {
    return (
      <div className={className} onKeyDown={handleKeyDown}>
        {body}
      </div>
    );
  }

  if (!action && onFinalSubmit) {
    return (
      <form
        ref={formRef}
        noValidate
        onSubmit={handleFinalSubmit}
        onKeyDown={handleKeyDown}
        onInput={() => {
          if (analyticsRef.current) analyticsRef.current.interacted = true;
        }}
        className={className}
      >
        {body}
      </form>
    );
  }

  return (
    <form
      ref={formRef}
      action={action}
      noValidate
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      onInput={() => {
        if (analyticsRef.current) analyticsRef.current.interacted = true;
      }}
      className={className}
    >
      {body}
    </form>
  );
}
