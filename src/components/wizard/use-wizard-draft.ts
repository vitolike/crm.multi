"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export interface WizardDraftData {
  v: 1;
  savedAt: string;
  step?: number;
  values: Record<string, string[]>;
}

export type WizardDraftStatus = "idle" | "saving" | "saved" | "restored";

interface UseWizardDraftOptions {
  /** Chave no localStorage; null/undefined desliga o rascunho (ex.: modo edição). */
  draftKey?: string | null;
  formRef: RefObject<HTMLFormElement | null>;
  /** Nomes de campos que nunca sao persistidos (alem de qualquer campo *password*). */
  excludeNames?: string[];
}

const DEFAULT_EXCLUDE = new Set(["password", "new_password", "confirm_password", "current_password"]);

/**
 * Rascunho local do wizard (auto-save com debounce + restauracao).
 * - Senhas/segredos NUNCA sao persistidos (excluidos pelo nome, case-insensitive).
 * - Restaura valores e a etapa em que o usuario parou.
 * - Ao concluir com sucesso, o chamador deve chamar clearDraft().
 */
export function useWizardDraft({ draftKey, formRef, excludeNames }: UseWizardDraftOptions) {
  const [status, setStatus] = useState<WizardDraftStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [restoredStep, setRestoredStep] = useState<number | undefined>(undefined);
  const stepRef = useRef<number | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const excludeRef = useRef<Set<string>>(new Set([...DEFAULT_EXCLUDE, ...(excludeNames ?? [])]));
  excludeRef.current = new Set([...DEFAULT_EXCLUDE, ...(excludeNames ?? [])]);

  const isExcluded = useCallback((name: string) => {
    const n = name.toLowerCase();
    return excludeRef.current.has(n) || n.includes("password") || n.includes("secret") || n.includes("token");
  }, []);

  const collect = useCallback((): Record<string, string[]> => {
    const form = formRef.current;
    if (!form) return {};
    const values: Record<string, string[]> = {};
    new FormData(form).forEach((value, name) => {
      if (typeof value !== "string" || isExcluded(name)) return;
      (values[name] ??= []).push(value);
    });
    return values;
  }, [formRef, isExcluded]);

  const saveNow = useCallback(() => {
    if (!draftKey) return;
    try {
      const data: WizardDraftData = {
        v: 1,
        savedAt: new Date().toISOString(),
        step: stepRef.current,
        values: collect(),
      };
      localStorage.setItem(draftKey, JSON.stringify(data));
      setSavedAt(new Date(data.savedAt));
      setStatus("saved");
    } catch {
      // localStorage indisponivel (modo privado etc.) — rascunho e opcional, nunca quebra o form.
    }
  }, [draftKey, collect]);

  const clearDraft = useCallback(() => {
    if (!draftKey) return;
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* noop */
    }
    setStatus("idle");
    setSavedAt(null);
    setRestoredStep(undefined);
    stepRef.current = undefined;
  }, [draftKey]);

  /** Registra a etapa atual (chamado pelo WizardShell via onStepChange) e salva na hora. */
  const recordStep = useCallback(
    (step: number) => {
      stepRef.current = step;
      saveNow();
    },
    [saveNow],
  );

  // Restauracao (uma vez, apos a montagem): valores + etapa.
  useEffect(() => {
    if (!draftKey) return;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(draftKey);
    } catch {
      return;
    }
    if (!raw) return;
    let data: WizardDraftData;
    try {
      data = JSON.parse(raw) as WizardDraftData;
    } catch {
      return;
    }
    if (data.v !== 1 || !data.values) return;
    const form = formRef.current;
    if (!form) return;
    for (const [name, vals] of Object.entries(data.values)) {
      if (isExcluded(name)) continue;
      const els = form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`[name="${CSS.escape(name)}"]`);
      els.forEach((el) => {
        if (el instanceof HTMLSelectElement) {
          if (el.multiple) {
            for (const opt of el.options) opt.selected = vals.includes(opt.value);
          } else if (vals[0] != null) {
            el.value = vals[0];
          }
        } else if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
          el.checked = vals.includes(el.value || "on");
        } else {
          el.value = vals[0] ?? "";
        }
      });
    }
    if (typeof data.step === "number") {
      stepRef.current = data.step;
      setRestoredStep(data.step);
    }
    const at = new Date(data.savedAt);
    if (!Number.isNaN(at.getTime())) setSavedAt(at);
    setStatus("restored");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  // Auto-save com debounce em qualquer digitacao/mudanca dentro do form.
  useEffect(() => {
    const form = formRef.current;
    if (!form || !draftKey) return;
    const onChange = () => {
      setStatus((s) => (s === "idle" ? s : "saving"));
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(saveNow, 800);
    };
    form.addEventListener("input", onChange);
    form.addEventListener("change", onChange);
    return () => {
      form.removeEventListener("input", onChange);
      form.removeEventListener("change", onChange);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [draftKey, formRef, saveNow]);

  return { status, savedAt, restoredStep, saveNow, clearDraft, recordStep, collect };
}

export function formatDraftTime(d: Date): string {
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
