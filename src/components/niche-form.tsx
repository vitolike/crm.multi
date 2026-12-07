"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle } from "@heroui/react";
import { ChevronDown, ChevronUp, Info, Plus, Trash2 } from "lucide-react";
import type { CustomField, Niche, Stage } from "@/db/schema";
import { checkSlugAvailabilityAction, createNicheAction, updateNicheAction } from "@/app/actions";
import type { FormState } from "@/lib/form-state";
import { nicheCreateSchema, slugify } from "@/lib/validators";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors, type WizardStepDef } from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";

const initialState: FormState = {};

const DEFAULT_STAGES: Stage[] = [
  { key: "novo", label: "Novo", color: "#2563eb" },
  { key: "contato", label: "Em contato", color: "#d97706" },
  { key: "qualificado", label: "Qualificado", color: "#38bdf8" },
  { key: "ganho", label: "Ganho", color: "#2563eb" },
  { key: "perdido", label: "Perdido", color: "#dc2626" },
];

const FIELD_TYPES: { value: string; label: string }[] = [
  { value: "text", label: "Texto" },
  { value: "number", label: "Número" },
  { value: "date", label: "Data" },
  { value: "select", label: "Lista de opções" },
  { value: "boolean", label: "Sim/Não (checkbox)" },
];

let uidSeq = 0;
const nextUid = () => `r${++uidSeq}`;

/** Gera chave snake_case a partir do rotulo (etapa/campo), ate o usuario editar a chave. */
function genKey(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

interface StageRow {
  uid: string;
  label: string;
  key: string;
  keyTouched: boolean;
  color: string;
}

interface FieldRow {
  uid: string;
  label: string;
  key: string;
  keyTouched: boolean;
  type: string;
  required: boolean;
  optionsText: string;
  /** Propriedades extras originais (unique, validation_rules...) preservadas no round-trip. */
  raw: Record<string, unknown>;
}

function stageToRow(s: Stage): StageRow {
  return { uid: nextUid(), label: s.label ?? "", key: s.key ?? "", keyTouched: true, color: s.color ?? "" };
}

function optionsToText(options?: (string | { value: string; label: string })[]): string {
  return (options ?? [])
    .map((o) => (typeof o === "string" ? o : o.label && o.label !== o.value ? `${o.value} | ${o.label}` : o.value))
    .join("\n");
}

function fieldToRow(f: CustomField): FieldRow {
  const { key, label, type, required, options, ...raw } = f;
  return {
    uid: nextUid(),
    label: label ?? "",
    key: key ?? "",
    keyTouched: true,
    type: type ?? "text",
    required: required === true,
    optionsText: optionsToText(options),
    raw: { ...raw },
  };
}

function textToOptions(text: string): (string | { value: string; label: string })[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [value, label] = line.split("|").map((s) => s.trim());
      return label && label !== value ? { value, label } : value;
    });
}

function serializeStages(rows: StageRow[]): Stage[] {
  return rows.map((r) => ({ key: r.key.trim(), label: r.label.trim(), ...(r.color.trim() ? { color: r.color.trim() } : {}) }));
}

function serializeFields(rows: FieldRow[]): Record<string, unknown>[] {
  return rows.map((r) => {
    const options = r.type === "select" ? textToOptions(r.optionsText) : [];
    return {
      ...r.raw,
      key: r.key.trim(),
      label: r.label.trim(),
      type: r.type,
      ...(r.required ? { required: true } : {}),
      ...(options.length ? { options } : {}),
    };
  });
}

function stagesToText(rows: StageRow[]): string {
  return serializeStages(rows)
    .map((s) => `${s.key} | ${s.label}${s.color ? ` | ${s.color}` : ""}`)
    .join("\n");
}

/** Mesmo parsing do servidor (modo avancado): "chave | rotulo | cor" por linha. */
function parseStagesText(text: string): { rows?: StageRow[]; error?: string } {
  const rows: StageRow[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const [key, label, color] = t.split("|").map((s) => s.trim());
    const k = (key || label || "").toLowerCase().replace(/\s+/g, "_");
    if (!k) return { error: `Linha sem chave válida: “${t.slice(0, 40)}”. Use o formato chave | rótulo | cor.` };
    rows.push({ uid: nextUid(), label: label || key, key: k, keyTouched: true, color: color ?? "" });
  }
  return { rows };
}

function rowsToStages(parsed: unknown): { rows?: FieldRow[]; error?: string } {
  if (!Array.isArray(parsed)) return { error: "O JSON precisa ser uma lista de campos, ex.: [{ \"key\": \"player_id\", \"label\": \"Player ID\", \"type\": \"text\" }]." };
  const rows: FieldRow[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") return { error: "Cada item da lista precisa ser um objeto com key, label e type." };
    rows.push(fieldToRow(item as CustomField));
  }
  return { rows };
}

function errorsFromZod(result: { success: boolean; error?: { issues: { path?: (string | number)[]; message: string }[] } }): WizardFieldErrors {
  if (result.success || !result.error) return {};
  const out: WizardFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path?.[0] != null ? String(issue.path[0]) : "";
    if (field && !(field in out)) out[field] = issue.message;
  }
  return out;
}

const isHexColor = (v: string) => /^#[0-9a-f]{6}$/i.test(v.trim());
const STAGE_KEY_RE = /^[a-z0-9_-]+$/;
const FIELD_KEY_RE = /^[a-z][a-z0-9_]*$/;

export function NicheForm({ initial }: { initial?: Niche }) {
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(isEdit ? updateNicheAction : createNicheAction, initialState);
  const formRef = useRef<HTMLFormElement | null>(null);

  const [nameValue, setNameValue] = useState(initial?.name ?? "");
  const [slugValue, setSlugValue] = useState(initial?.slug ?? "");
  const [slugTaken, setSlugTaken] = useState(false);
  const [nicheColor, setNicheColor] = useState(initial?.color ?? "#2563eb");

  const [stageRows, setStageRows] = useState<StageRow[]>(() =>
    initial?.stages?.length ? initial.stages.map(stageToRow) : DEFAULT_STAGES.map(stageToRow),
  );
  const [fieldRows, setFieldRows] = useState<FieldRow[]>(() => (initial?.customFields ?? []).map(fieldToRow));

  const [funilAdvanced, setFunilAdvanced] = useState(false);
  const [funilText, setFunilText] = useState("");
  const [funilAdvError, setFunilAdvError] = useState<string | null>(null);
  const [camposAdvanced, setCamposAdvanced] = useState(false);
  const [camposText, setCamposText] = useState("");
  const [camposAdvError, setCamposAdvError] = useState<string | null>(null);

  const draft = useWizardDraft({ draftKey: isEdit ? null : "crm-multi:niche:novo:v1", formRef });

  const candidateSlug = slugify(slugValue.trim() || nameValue.trim() || "");

  useEffect(() => {
    if (!candidateSlug || (isEdit && candidateSlug === initial?.slug)) {
      setSlugTaken(false);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await checkSlugAvailabilityAction({ kind: "niche", slug: candidateSlug });
        setSlugTaken(!result.available);
      } catch {
        setSlugTaken(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [candidateSlug, isEdit, initial?.slug]);

  // Apos restaurar rascunho (modo visual), ressincroniza identidade + linhas a partir dos JSONs ocultos.
  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const fd = new FormData(formRef.current);
    const get = (k: string) => {
      const v = fd.get(k);
      return typeof v === "string" ? v : "";
    };
    if (get("name")) setNameValue(get("name"));
    if (get("slug")) setSlugValue(get("slug"));
    if (get("color")) setNicheColor(get("color"));
    try {
      const stages = JSON.parse(get("stages_json") || "") as Stage[];
      if (Array.isArray(stages) && stages.length) setStageRows(stages.map(stageToRow));
    } catch { /* mantem as linhas atuais */ }
    try {
      const fields = JSON.parse(get("custom_fields_builder_json") || "") as CustomField[];
      if (Array.isArray(fields)) setFieldRows(fields.map(fieldToRow));
    } catch { /* mantem as linhas atuais */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  /* ---------------------------------------------------------- linhas: helpers */

  const updateStage = (uid: string, patch: Partial<StageRow>) =>
    setStageRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));

  const moveStage = (idx: number, dir: -1 | 1) =>
    setStageRows((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });

  const updateField = (uid: string, patch: Partial<FieldRow>) =>
    setFieldRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));

  const moveField = (idx: number, dir: -1 | 1) =>
    setFieldRows((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });

  const toggleFunilMode = () => {
    if (!funilAdvanced) {
      setFunilText(stagesToText(stageRows));
      setFunilAdvError(null);
      setFunilAdvanced(true);
    } else {
      const parsed = parseStagesText(funilText);
      if (parsed.error || !parsed.rows?.length) {
        setFunilAdvError(parsed.error ?? "Nenhuma etapa encontrada no texto.");
        return;
      }
      setStageRows(parsed.rows);
      setFunilAdvError(null);
      setFunilAdvanced(false);
    }
  };

  const toggleCamposMode = () => {
    if (!camposAdvanced) {
      setCamposText(JSON.stringify(serializeFields(fieldRows), null, 2));
      setCamposAdvError(null);
      setCamposAdvanced(true);
    } else {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(camposText || "[]") as unknown;
      } catch {
        setCamposAdvError("JSON inválido. Confira aspas e vírgulas — ou volte ao modo visual sem salvar o texto.");
        return;
      }
      const parsed = rowsToStages(parsedJson);
      if (parsed.error || !parsed.rows) {
        setCamposAdvError(parsed.error ?? "Não foi possível ler os campos.");
        return;
      }
      setFieldRows(parsed.rows);
      setCamposAdvError(null);
      setCamposAdvanced(false);
    }
  };

  /* --------------------------------------------------------------- validacao */

  const validateStages = (): WizardFieldErrors => {
    const errs: WizardFieldErrors = {};
    if (!stageRows.length) errs.stages = "Adicione ao menos uma etapa do funil.";
    if (stageRows.length > 40) errs.stages = "Máximo de 40 etapas no funil.";
    const seen = new Set<string>();
    stageRows.forEach((r, i) => {
      if (!r.label.trim()) errs[`stage_${i}_label`] = "Informe o rótulo desta etapa.";
      const key = r.key.trim();
      if (!key) errs[`stage_${i}_key`] = "Informe a chave (ex.: primeiro_deposito) — ela é gerada do rótulo se deixar em branco ao digitar.";
      else if (!STAGE_KEY_RE.test(key)) errs[`stage_${i}_key`] = "Chave inválida: só minúsculas, números, _ ou -.";
      else if (seen.has(key)) errs[`stage_${i}_key`] = "Chave repetida — cada etapa precisa de uma chave única.";
      seen.add(key);
      if (r.color.trim().length > 20) errs[`stage_${i}_color`] = "Cor muito longa (máx. 20 caracteres).";
    });
    return errs;
  };

  const validateFields = (): WizardFieldErrors => {
    const errs: WizardFieldErrors = {};
    if (fieldRows.length > 80) errs.custom_fields = "Máximo de 80 campos por nicho.";
    const seen = new Set<string>();
    fieldRows.forEach((r, i) => {
      if (!r.label.trim()) errs[`field_${i}_label`] = "Informe o rótulo deste campo.";
      const key = r.key.trim();
      if (!key) errs[`field_${i}_key`] = "Informe a chave (ex.: player_id) — ela é gerada do rótulo se deixar em branco ao digitar.";
      else if (!FIELD_KEY_RE.test(key)) errs[`field_${i}_key`] = "Chave inválida: comece com letra; só minúsculas, números e _.";
      else if (seen.has(key)) errs[`field_${i}_key`] = "Chave repetida — cada campo precisa de uma chave única.";
      seen.add(key);
      if (r.type === "select") {
        const opts = textToOptions(r.optionsText);
        if (!opts.length) errs[`field_${i}_options`] = "Adicione ao menos uma opção (uma por linha).";
        else if (opts.some((o) => (typeof o === "string" ? o : o.value).length > 80)) {
          errs[`field_${i}_options`] = "Cada opção pode ter no máximo 80 caracteres.";
        }
      }
    });
    return errs;
  };

  const validateById = async (stepId: string, form: HTMLFormElement): Promise<WizardFieldErrors> => {
    const fd = new FormData(form);
    const get = (k: string) => {
      const v = fd.get(k);
      return typeof v === "string" ? v : "";
    };
    if (stepId === "identidade") {
      const errs = errorsFromZod(
        nicheCreateSchema
          .pick({ name: true, slug: true, description: true, color: true, is_active: true })
          .safeParse({
            name: get("name"),
            slug: get("slug") || undefined,
            description: get("description") || undefined,
            color: get("color") || undefined,
            is_active: fd.get("is_active") === "true",
          }),
      );
      if (slugTaken && !errs.slug) errs.slug = `O slug “${candidateSlug}” já está em uso por outro nicho.`;
      return errs;
    }
    if (stepId === "funil") {
      if (funilAdvanced) {
        const parsed = parseStagesText(get("stages_text"));
        if (parsed.error || !parsed.rows?.length) return { stages_text: parsed.error ?? "Nenhuma etapa encontrada no texto." };
        const rows = parsed.rows;
        setStageRows(rows);
        return validateStagesFor(rows);
      }
      return validateStages();
    }
    if (stepId === "campos") {
      if (camposAdvanced) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(get("custom_fields_json") || "[]") as unknown;
        } catch {
          return { custom_fields_json: "JSON inválido. Confira aspas e vírgulas — ou volte ao modo visual." };
        }
        const parsed = rowsToStages(parsedJson);
        if (parsed.error || !parsed.rows) return { custom_fields_json: parsed.error ?? "Não foi possível ler os campos." };
        setFieldRows(parsed.rows);
        return validateFieldsFor(parsed.rows);
      }
      return validateFields();
    }
    if (stepId === "revisao") {
      for (const id of ["identidade", "funil", "campos"]) {
        const errs = await validateById(id, form);
        if (Object.keys(errs).length) return errs;
      }
    }
    return {};
  };

  // Validadores puros sobre uma lista (usados tambem apos parse do modo avancado).
  function validateStagesFor(rows: StageRow[]): WizardFieldErrors {
    const errs: WizardFieldErrors = {};
    if (!rows.length) errs.stages = "Adicione ao menos uma etapa do funil.";
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      if (!r.label.trim()) errs[`stage_${i}_label`] = "Informe o rótulo desta etapa.";
      const key = r.key.trim();
      if (!key) errs[`stage_${i}_key`] = "Informe a chave desta etapa.";
      else if (!STAGE_KEY_RE.test(key)) errs[`stage_${i}_key`] = "Chave inválida: só minúsculas, números, _ ou -.";
      else if (seen.has(key)) errs[`stage_${i}_key`] = "Chave repetida — cada etapa precisa de uma chave única.";
      seen.add(key);
    });
    return errs;
  }

  function validateFieldsFor(rows: FieldRow[]): WizardFieldErrors {
    const errs: WizardFieldErrors = {};
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      if (!r.label.trim()) errs[`field_${i}_label`] = "Informe o rótulo deste campo.";
      const key = r.key.trim();
      if (!key) errs[`field_${i}_key`] = "Informe a chave deste campo.";
      else if (!FIELD_KEY_RE.test(key)) errs[`field_${i}_key`] = "Chave inválida: comece com letra; só minúsculas, números e _.";
      else if (seen.has(key)) errs[`field_${i}_key`] = "Chave repetida — cada campo precisa de uma chave única.";
      seen.add(key);
      if (r.type === "select" && !textToOptions(r.optionsText).length) {
        errs[`field_${i}_options`] = "Adicione ao menos uma opção (uma por linha).";
      }
    });
    return errs;
  }

  const handleStepChange = (index: number, stepId: string) => {
    if (!isEdit) draft.recordStep(index);
    void stepId;
  };

  const draftIndicator = !isEdit && draft.savedAt ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
      <Info className="h-3.5 w-3.5" aria-hidden />
      {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Salvo às ${formatDraftTime(draft.savedAt)} neste navegador`}
    </span>
  ) : null;

  const steps: WizardStepDef[] = useMemo(
    () => [
      { id: "identidade", title: "Identidade", description: "Nome, endereço público e cor deste nicho." },
      { id: "funil", title: "Funil", description: "Etapas do pipeline dos leads deste nicho, na ordem em que aparecem." },
      { id: "campos", title: "Campos do lead", description: "Perguntas extras coletadas no cadastro do lead (player, VIP, primeiro depósito…)." },
      { id: "revisao", title: "Revisão", description: "Confira funil e campos antes de salvar." },
    ],
    [],
  );

  const initialKeys = useMemo(() => new Set((initial?.stages ?? []).map((s) => s.key)), [initial]);
  const renamedStageKeys = isEdit
    ? serializeStages(stageRows).filter((s) => s.key && !initialKeys.has(s.key)).map((s) => s.key)
    : [];

  const fieldStepMap: Record<string, string> = {
    name: "identidade",
    slug: "identidade",
    description: "identidade",
    color: "identidade",
    is_active: "identidade",
    stages: "funil",
    stages_text: "funil",
    custom_fields: "campos",
    custom_fields_json: "campos",
  };
  stageRows.forEach((_, i) => {
    fieldStepMap[`stage_${i}_label`] = "funil";
    fieldStepMap[`stage_${i}_key`] = "funil";
    fieldStepMap[`stage_${i}_color`] = "funil";
  });
  fieldRows.forEach((_, i) => {
    fieldStepMap[`field_${i}_label`] = "campos";
    fieldStepMap[`field_${i}_key`] = "campos";
    fieldStepMap[`field_${i}_options`] = "campos";
  });

  const moveButtons = (idx: number, total: number, onMove: (dir: -1 | 1) => void, label: string) => (
    <div className="flex gap-1" aria-label={`Reordenar ${label}`}>
      <button
        type="button"
        disabled={idx === 0}
        onClick={() => onMove(-1)}
        aria-label={`Mover ${label} para cima`}
        className="btn-ghost-native !min-h-9 !px-2.5 disabled:opacity-40"
      >
        <ChevronUp className="h-4 w-4" aria-hidden />
      </button>
      <button
        type="button"
        disabled={idx === total - 1}
        onClick={() => onMove(1)}
        aria-label={`Mover ${label} para baixo`}
        className="btn-ghost-native !min-h-9 !px-2.5 disabled:opacity-40"
      >
        <ChevronDown className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );

  const panels = [
    <div key="identidade" className="space-y-4">
      {isEdit && <input type="hidden" name="niche_id" value={initial!.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="niche-name">
            Nome <span className="text-red-300">*</span>
          </label>
          <input id="niche-name" name="name" value={nameValue} onChange={(e) => setNameValue(e.target.value)} className="field-input" placeholder="iGaming" />
          <FieldError name="name" />
        </div>
        <div>
          <label className="field-label" htmlFor="niche-slug">Slug (vazio = gera do nome)</label>
          <input id="niche-slug" name="slug" value={slugValue} onChange={(e) => setSlugValue(e.target.value)} className="field-input" placeholder="igaming" autoComplete="off" />
          <FieldHelp>
            Endereço público: <span className="font-mono">{candidateSlug ? `/niches/${candidateSlug}` : "/niches/…"}</span>
            {candidateSlug && (isEdit && candidateSlug === initial?.slug ? " (atual)" : slugTaken ? " — já em uso" : " — disponível")}
          </FieldHelp>
          <FieldError name="slug" />
        </div>
      </div>
      <div>
        <label className="field-label" htmlFor="niche_description">Descrição</label>
        <textarea id="niche_description" name="description" rows={2} defaultValue={initial?.description ?? ""} className="field-input" />
        <FieldError name="description" />
      </div>
      <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
        <div>
          <label className="field-label" htmlFor="niche_color">Cor</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Cor do nicho (seletor)"
              value={isHexColor(nicheColor) ? nicheColor : "#2563eb"}
              onChange={(e) => setNicheColor(e.target.value)}
              className="h-11 w-12 shrink-0 cursor-pointer rounded-xl border border-white/[0.08] bg-white/[0.06] p-1"
            />
            <input id="niche_color" name="color" value={nicheColor} onChange={(e) => setNicheColor(e.target.value)} className="field-input font-mono" aria-label="Cor do nicho (hex)" />
          </div>
          <FieldError name="color" />
        </div>
        <label className="flex items-end gap-3 pb-2 text-sm">
          <input type="checkbox" name="is_active" value="true" defaultChecked={initial ? initial.isActive : true} className="h-4 w-4 accent-blue-500" />
          Nicho ativo
        </label>
      </div>
    </div>,

    <div key="funil" className="space-y-3">
      {!funilAdvanced ? (
        <>
          <p className="text-xs text-zinc-500">
            A ordem abaixo é a ordem das etapas no pipeline. A <strong>chave</strong> é o identificador técnico (usado nos leads existentes) — o rótulo você pode renomear à vontade; a chave, evite mudar depois que houver leads.
          </p>
          <ol className="space-y-2">
            {stageRows.map((row, i) => (
              <li key={row.uid} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                <div className="flex flex-wrap items-start gap-2">
                  <span className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-[11px] font-bold text-zinc-300" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="min-w-40 flex-1">
                    <label className="field-label" htmlFor={`stage-${row.uid}-label`}>Rótulo</label>
                    <input
                      id={`stage-${row.uid}-label`}
                      name={`stage_${i}_label`}
                      className="field-input"
                      placeholder="Ex.: Primeiro depósito"
                      value={row.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        updateStage(row.uid, row.keyTouched ? { label } : { label, key: genKey(label) });
                      }}
                    />
                    <FieldError name={`stage_${i}_label`} />
                  </div>
                  <div className="min-w-36 flex-1">
                    <label className="field-label" htmlFor={`stage-${row.uid}-key`}>Chave</label>
                    <input
                      id={`stage-${row.uid}-key`}
                      name={`stage_${i}_key`}
                      className="field-input font-mono text-xs"
                      placeholder="primeiro_deposito"
                      value={row.key}
                      onChange={(e) => updateStage(row.uid, { key: e.target.value, keyTouched: true })}
                    />
                    <FieldError name={`stage_${i}_key`} />
                  </div>
                  <div className="w-32">
                    <label className="field-label" htmlFor={`stage-${row.uid}-color`}>Cor</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={`Cor da etapa ${row.label || i + 1}`}
                        value={isHexColor(row.color) ? row.color : "#2563eb"}
                        onChange={(e) => updateStage(row.uid, { color: e.target.value })}
                        className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-white/[0.08] bg-white/[0.06] p-0.5"
                      />
                      <input
                        id={`stage-${row.uid}-color`}
                        name={`stage_${i}_color`}
                        className="field-input !px-2 font-mono text-xs"
                        value={row.color}
                        placeholder="#2563eb"
                        onChange={(e) => updateStage(row.uid, { color: e.target.value })}
                      />
                    </div>
                    <FieldError name={`stage_${i}_color`} />
                  </div>
                  <div className="mt-5 flex items-center gap-1">
                    {moveButtons(i, stageRows.length, (dir) => moveStage(i, dir), row.label || `etapa ${i + 1}`)}
                    <button
                      type="button"
                      disabled={stageRows.length <= 1}
                      aria-label={`Remover etapa ${row.label || i + 1}`}
                      onClick={() => setStageRows((prev) => prev.filter((r) => r.uid !== row.uid))}
                      className="btn-ghost-native !min-h-9 !px-2.5 text-red-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          {stageRows.length === 0 && <p className="text-sm text-zinc-400">Nenhuma etapa. Adicione a primeira abaixo.</p>}
          <FieldError name="stages" />
          <button
            type="button"
            className="btn-ghost-native"
            onClick={() => setStageRows((prev) => [...prev, { uid: nextUid(), label: "", key: "", keyTouched: false, color: "#2563eb" }])}
          >
            <Plus className="h-4 w-4" aria-hidden /> Adicionar etapa
          </button>
          <input type="hidden" name="stages_json" value={JSON.stringify(serializeStages(stageRows))} readOnly />
        </>
      ) : (
        <div className="space-y-2">
          <label className="field-label" htmlFor="stages_text">Etapas em texto — uma por linha: chave | rótulo | cor</label>
          <textarea id="stages_text" name="stages_text" rows={6} className="field-input font-mono text-xs" defaultValue={funilText} onChange={(e) => setFunilText(e.target.value)} />
          {funilAdvError && (
            <p role="alert" className="text-xs text-red-300">{funilAdvError}</p>
          )}
          <FieldError name="stages_text" />
        </div>
      )}
      <div>
        <button type="button" className="text-xs font-medium text-blue-300 underline" onClick={toggleFunilMode}>
          {funilAdvanced ? "Voltar ao modo visual" : "Editar como texto (avançado)"}
        </button>
      </div>
    </div>,

    <div key="campos" className="space-y-3">
      {!camposAdvanced ? (
        <>
          <p className="text-xs text-zinc-500">
            Estes campos aparecem no cadastro do lead e são salvos em <span className="font-mono">metadata</span>. A <strong>chave</strong> é o nome técnico no banco — depois de criar o nicho, evite renomeá-la.
          </p>
          <div className="space-y-2">
            {fieldRows.map((row, i) => {
              const typeKnown = FIELD_TYPES.some((t) => t.value === row.type);
              return (
                <div key={row.uid} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-40 flex-1">
                      <label className="field-label" htmlFor={`field-${row.uid}-label`}>Rótulo</label>
                      <input
                        id={`field-${row.uid}-label`}
                        name={`field_${i}_label`}
                        className="field-input"
                        placeholder="Ex.: Player ID"
                        value={row.label}
                        onChange={(e) => {
                          const label = e.target.value;
                          updateField(row.uid, row.keyTouched ? { label } : { label, key: genKey(label) });
                        }}
                      />
                      <FieldError name={`field_${i}_label`} />
                    </div>
                    <div className="min-w-36 flex-1">
                      <label className="field-label" htmlFor={`field-${row.uid}-key`}>Chave</label>
                      <input
                        id={`field-${row.uid}-key`}
                        name={`field_${i}_key`}
                        className="field-input font-mono text-xs"
                        placeholder="player_id"
                        value={row.key}
                        onChange={(e) => updateField(row.uid, { key: e.target.value, keyTouched: true })}
                      />
                      <FieldError name={`field_${i}_key`} />
                    </div>
                    <div className="w-44">
                      <label className="field-label" htmlFor={`field-${row.uid}-type`}>Tipo</label>
                      <select id={`field-${row.uid}-type`} name={`field_${i}_type`} className="field-input" value={row.type} onChange={(e) => updateField(row.uid, { type: e.target.value })}>
                        {!typeKnown && <option value={row.type}>{row.type} (atual)</option>}
                        {FIELD_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>{t.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="mt-5 flex items-center gap-1">
                      {moveButtons(i, fieldRows.length, (dir) => moveField(i, dir), row.label || `campo ${i + 1}`)}
                      <button
                        type="button"
                        aria-label={`Remover campo ${row.label || i + 1}`}
                        onClick={() => setFieldRows((prev) => prev.filter((r) => r.uid !== row.uid))}
                        className="btn-ghost-native !min-h-9 !px-2.5 text-red-300"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2">
                    <label className="flex items-center gap-2 pt-1 text-sm">
                      <input
                        type="checkbox"
                        checked={row.required}
                        onChange={(e) => updateField(row.uid, { required: e.target.checked })}
                        className="h-4 w-4 accent-blue-500"
                      />
                      Obrigatório no cadastro do lead
                    </label>
                    {row.type === "select" && (
                      <div className="min-w-56 flex-1">
                        <label className="field-label" htmlFor={`field-${row.uid}-options`}>Opções (uma por linha; “valor | Rótulo” quando forem diferentes)</label>
                        <textarea
                          id={`field-${row.uid}-options`}
                          name={`field_${i}_options`}
                          rows={3}
                          className="field-input text-xs"
                          placeholder={"bronze\nsilver\nouro | Ouro"}
                          value={row.optionsText}
                          onChange={(e) => updateField(row.uid, { optionsText: e.target.value })}
                        />
                        <FieldError name={`field_${i}_options`} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {fieldRows.length === 0 && <p className="text-sm text-zinc-400">Nenhum campo extra. Leads deste nicho terão só os campos padrão.</p>}
          <FieldError name="custom_fields" />
          <button
            type="button"
            className="btn-ghost-native"
            onClick={() =>
              setFieldRows((prev) => [...prev, { uid: nextUid(), label: "", key: "", keyTouched: false, type: "text", required: false, optionsText: "", raw: {} }])
            }
          >
            <Plus className="h-4 w-4" aria-hidden /> Adicionar campo
          </button>
          <input type="hidden" name="custom_fields_builder_json" value={JSON.stringify(serializeFields(fieldRows))} readOnly />
        </>
      ) : (
        <div className="space-y-2">
          <label className="field-label" htmlFor="custom_fields_json">Campos em JSON (metadata)</label>
          <textarea
            id="custom_fields_json"
            name="custom_fields_json"
            rows={8}
            className="field-input font-mono text-xs"
            defaultValue={camposText}
            onChange={(e) => setCamposText(e.target.value)}
            placeholder={`[{ "key": "player_id", "label": "Player ID", "type": "text" }, { "key": "primeiro_deposito", "label": "Primeiro depósito", "type": "boolean" }, { "key": "vip_tier", "label": "VIP", "type": "select", "options": ["bronze", "silver", "gold"] }]`}
          />
          <p className="text-xs text-zinc-500">Tipos: text, number, date, select (com options), boolean. Ao voltar ao modo visual, o JSON é convertido em linhas.</p>
          {camposAdvError && (
            <p role="alert" className="text-xs text-red-300">{camposAdvError}</p>
          )}
          <FieldError name="custom_fields_json" />
        </div>
      )}
      <div>
        <button type="button" className="text-xs font-medium text-blue-300 underline" onClick={toggleCamposMode}>
          {camposAdvanced ? "Voltar ao modo visual" : "Editar como JSON (avançado)"}
        </button>
      </div>
    </div>,

    <div key="revisao" className="space-y-4">
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
          <dt className="text-zinc-400">Nome</dt>
          <dd className="font-medium text-zinc-100">{nameValue || "—"}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
          <dt className="text-zinc-400">Slug</dt>
          <dd className="font-mono text-zinc-100">{candidateSlug || "—"}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
          <dt className="text-zinc-400">Cor do nicho</dt>
          <dd className="flex items-center gap-2 font-medium text-zinc-100">
            <span aria-hidden="true" className="inline-block h-4 w-4 rounded-full border border-white/20" style={{ backgroundColor: isHexColor(nicheColor) ? nicheColor : "#2563eb" }} />
            {nicheColor || "—"}
          </dd>
        </div>
      </dl>

      <div>
        <h3 className="mb-2 text-sm font-bold text-zinc-200">Funil ({serializeStages(stageRows).length} etapas)</h3>
        <ol className="flex flex-wrap gap-1.5">
          {serializeStages(stageRows).map((s, i) => (
            <li key={`${s.key}-${i}`} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color || "#71717a" }} />
              {i + 1}. {s.label} <span className="font-mono text-zinc-500">({s.key})</span>
            </li>
          ))}
        </ol>
        {renamedStageKeys.length > 0 && (
          <p role="status" className="mt-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
            Atenção: a(s) chave(s) <span className="font-mono">{renamedStageKeys.join(", ")}</span> não existiam neste nicho. Leads nas etapas antigas podem ficar órfãos — em geral, renomeie só o rótulo.
          </p>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-bold text-zinc-200">Campos do lead ({fieldRows.length})</h3>
        {fieldRows.length === 0 ? (
          <p className="text-sm text-zinc-400">Nenhum campo extra.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-white/[0.08]">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-white/[0.04] text-zinc-400 uppercase">
                  <th className="px-3 py-2 font-semibold">Rótulo</th>
                  <th className="px-3 py-2 font-semibold">Chave</th>
                  <th className="px-3 py-2 font-semibold">Tipo</th>
                  <th className="px-3 py-2 font-semibold">Obrig.</th>
                  <th className="px-3 py-2 font-semibold">Opções</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {fieldRows.map((r) => (
                  <tr key={r.uid} className="text-zinc-300">
                    <td className="px-3 py-2 font-medium">{r.label || "—"}</td>
                    <td className="px-3 py-2 font-mono">{r.key || "—"}</td>
                    <td className="px-3 py-2">{r.type}</td>
                    <td className="px-3 py-2">{r.required ? "Sim" : "Não"}</td>
                    <td className="px-3 py-2">{r.type === "select" ? textToOptions(r.optionsText).length : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>,
  ];

  return (
    <>
      {state.error && !state.fieldErrors && (
        <Alert status="danger" className="mb-5">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível salvar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}

      <WizardShell
        steps={steps}
        action={formAction}
        formRef={formRef}
        validateStep={validateById}
        fieldStepMap={fieldStepMap}
        serverErrors={state.fieldErrors}
        submitError={state.error}
        analyticsFormId="niche"
        initialStep={draft.restoredStep}
        submitLabel={isEdit ? "Salvar nicho" : "Criar nicho"}
        pending={pending}
        pendingLabel="Salvando…"
        cancelHref="/niches"
        draftIndicator={draftIndicator}
        onSaveDraft={isEdit ? undefined : () => draft.saveNow()}
        onStepChange={handleStepChange}
        onSubmitConfirmed={() => {
          if (!isEdit) draft.clearDraft();
        }}
      >
        {panels}
      </WizardShell>
    </>
  );
}
