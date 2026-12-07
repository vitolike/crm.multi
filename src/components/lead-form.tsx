"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Input, Label, TextField } from "@heroui/react";
import { Info, Shapes, TriangleAlert } from "lucide-react";
import type { Company, CustomField, Lead, Niche } from "@/db/schema";
import { checkLeadDuplicateAction, createLeadAction, updateLeadAction } from "@/app/actions";
import type { FormState } from "@/lib/form-state";
import { formatCpfInput, formatMetadataValue, formatPhoneInput, maskCpf } from "@/lib/format";
import { leadCreateSchema } from "@/lib/validators";
import { DynamicFieldInput, EmailInput, PhoneInput, TextInput } from "@/components/form-fields";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors, type WizardStepDef } from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";

interface LeadFormProps {
  companies: Pick<Company, "id" | "name">[];
  niches: Pick<Niche, "id" | "name" | "stages" | "customFields">[];
  /** Schema efetivo por escopo (lead_fields); se ausente, usa niches.customFields (legado). */
  fieldDefs?: { companyId: string | null; nicheId: string; fields: CustomField[] }[];
  initial?: Lead;
  defaultCompanyId?: string;
  defaultNicheId?: string;
}

const initialState: FormState = {};

const SOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: "manual", label: "Manual (digitado pela equipe)" },
  { value: "landing", label: "Landing page" },
  { value: "afiliado", label: "Afiliado" },
  { value: "indicacao", label: "Indicação" },
  { value: "import", label: "Importação" },
  { value: "outro", label: "Outro" },
];

const NICHE_CHUNK = 6;

function formValues(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  new FormData(form).forEach((v, k) => {
    if (typeof v === "string" && !(k in out)) out[k] = v;
  });
  return out;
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

type DupWarning = { name: string; leadId: string; matchedBy: string } | null;

export function LeadForm({ companies, niches, fieldDefs, initial, defaultCompanyId, defaultNicheId }: LeadFormProps) {
  const isEdit = Boolean(initial);
  const action = isEdit ? updateLeadAction : createLeadAction;
  const [state, formAction, pending] = useActionState(action, initialState);
  const formRef = useRef<HTMLFormElement | null>(null);

  const [companyId, setCompanyId] = useState(initial?.companyId ?? defaultCompanyId ?? companies[0]?.id ?? "");
  const [nicheId, setNicheId] = useState(initial?.nicheId ?? defaultNicheId ?? niches[0]?.id ?? "");
  const [cpf, setCpf] = useState(() => (initial?.cpf ? maskCpf(initial.cpf) : ""));
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [dupWarning, setDupWarning] = useState<DupWarning>(null);
  const [reviewSnapshot, setReviewSnapshot] = useState<Record<string, string>>({});

  const niche = useMemo(() => niches.find((n) => n.id === nicheId), [niches, nicheId]);
  const stages = niche?.stages?.length ? niche.stages : [];
  const customFields: CustomField[] = useMemo(() => {
    const scoped =
      fieldDefs?.find((d) => d.nicheId === nicheId && d.companyId === companyId) ??
      fieldDefs?.find((d) => d.nicheId === nicheId && d.companyId === null);
    return scoped ? scoped.fields : (niche?.customFields ?? []);
  }, [fieldDefs, nicheId, companyId, niche]);

  const nicheChunks = useMemo(() => {
    const chunks: CustomField[][] = [];
    for (let i = 0; i < customFields.length; i += NICHE_CHUNK) chunks.push(customFields.slice(i, i + NICHE_CHUNK));
    return chunks;
  }, [customFields]);

  const steps: WizardStepDef[] = useMemo(() => {
    const list: WizardStepDef[] = [
      { id: "contexto", title: "Contexto", description: "Empresa e nicho definem a deduplicação e os campos extras deste lead." },
      { id: "dados", title: "Dados do lead", description: "O essencial para identificar o lead no painel." },
      { id: "contato", title: "Contato", description: "Como falar com este lead. Informe ao menos e-mail ou telefone, se já tiver." },
      { id: "documentos", title: "Identificação", description: "CPF é usado para não duplicar o lead nesta empresa. Pode pular por agora.", optional: true },
      ...nicheChunks.map((chunk, i) => ({
        id: `nicho-${i}`,
        title: nicheChunks.length > 1 ? `Campos do nicho ${i + 1}/${nicheChunks.length}` : "Campos do nicho",
        description: `Perguntas específicas de ${niche?.name ?? "nicho"}.`,
      })),
      { id: "organizacao", title: "Organização", description: "Origem, responsável e pontuação — tudo pode ser ajustado depois.", optional: true },
      { id: "observacoes", title: "Observações", description: "Contexto livre para a equipe (próxima ação, preferências…).", optional: true },
      { id: "revisao", title: "Revisão", description: "Confira tudo antes de confirmar. Você pode voltar em qualquer etapa." },
    ];
    return list;
  }, [nicheChunks, niche?.name]);

  const fieldStepMap = useMemo(() => {
    const map: Record<string, string> = {
      company_id: "contexto",
      niche_id: "contexto",
      name: "dados",
      status: "dados",
      email: "contato",
      phone: "contato",
      cpf: "documentos",
      document: "documentos",
      source: "organizacao",
      score: "organizacao",
      assigned_to: "organizacao",
      notes: "observacoes",
    };
    customFields.forEach((f) => {
      const chunkIdx = nicheChunks.findIndex((c) => c.some((x) => x.key === f.key));
      map[`metadata_${f.key}`] = chunkIdx >= 0 ? `nicho-${chunkIdx}` : "revisao";
    });
    return map;
  }, [customFields, nicheChunks]);

  // Rascunho local (somente na criacao; na edicao os valores vem da entidade).
  const draft = useWizardDraft({
    draftKey: isEdit ? null : "crm-multi:lead:novo:v1",
    formRef,
  });

  // Sincroniza campos controlados apos restaurar o rascunho (o restore escreve no DOM).
  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const v = formValues(formRef.current);
    if (v.company_id) setCompanyId(v.company_id);
    if (v.niche_id) setNicheId(v.niche_id);
    if (v.cpf != null) setCpf(formatCpfInput(v.cpf));
    if (v.phone != null) setPhone(formatPhoneInput(v.phone));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  const runDuplicateCheck = async (form: HTMLFormElement, stepId: string) => {
    // Na etapa de contato so checa por e-mail; na de documentos, checagem completa.
    try {
      const v = formValues(form);
      const result = await checkLeadDuplicateAction({
        company_id: v.company_id ?? companyId,
        cpf: stepId === "documentos" ? v.cpf || null : null,
        email: v.email || null,
        document: stepId === "documentos" ? v.document || null : null,
        excludeLeadId: initial?.id ?? null,
      });
      setDupWarning(result.duplicate && result.leadId ? { name: result.name ?? "lead existente", leadId: result.leadId, matchedBy: result.matchedBy ?? "cpf" } : null);
    } catch {
      // Verificacao assincrona e consultiva: falha de rede nao bloqueia o cadastro.
    }
  };

  const validateById = async (stepId: string, form: HTMLFormElement): Promise<WizardFieldErrors> => {
    const v = formValues(form);
    if (stepId === "contexto") {
      return errorsFromZod(leadCreateSchema.pick({ company_id: true, niche_id: true }).safeParse({ company_id: v.company_id, niche_id: v.niche_id }));
    }
    if (stepId === "dados") {
      return errorsFromZod(leadCreateSchema.pick({ name: true, status: true }).safeParse({ name: v.name, status: v.status || undefined }));
    }
    if (stepId === "contato") {
      const errs = errorsFromZod(leadCreateSchema.pick({ email: true, phone: true }).safeParse({ email: v.email || undefined, phone: v.phone || undefined }));
      if (!Object.keys(errs).length) await runDuplicateCheck(form, stepId);
      return errs;
    }
    if (stepId === "documentos") {
      const errs = errorsFromZod(leadCreateSchema.pick({ cpf: true, document: true }).safeParse({ cpf: v.cpf || undefined, document: v.document || undefined }));
      if (!Object.keys(errs).length) await runDuplicateCheck(form, stepId);
      return errs;
    }
    if (stepId.startsWith("nicho-")) {
      const chunkIdx = Number(stepId.slice("nicho-".length));
      const chunk = nicheChunks[chunkIdx] ?? [];
      const errs: WizardFieldErrors = {};
      for (const field of chunk) {
        if (!field.required) continue;
        const raw = v[`metadata_${field.key}`];
        const empty = raw == null || String(raw).trim() === "";
        if (empty) errs[`metadata_${field.key}`] = `Informe “${field.label}” (campo obrigatório do nicho).`;
      }
      return errs;
    }
    if (stepId === "organizacao") {
      return errorsFromZod(
        leadCreateSchema.pick({ source: true, assigned_to: true, score: true }).safeParse({
          source: v.source || undefined,
          assigned_to: v.assigned_to || undefined,
          score: v.score ? Number(v.score) : undefined,
        }),
      );
    }
    if (stepId === "observacoes") {
      return errorsFromZod(leadCreateSchema.pick({ notes: true }).safeParse({ notes: v.notes || undefined }));
    }
    if (stepId === "revisao") {
      for (const s of steps.filter((x) => x.id !== "revisao")) {
        const errs = await validateById(s.id, form);
        if (Object.keys(errs).length) return errs;
      }
      return {};
    }
    return {};
  };

  const handleStepChange = (index: number, stepId: string) => {
    if (!isEdit) draft.recordStep(index);
    if (stepId === "revisao" && formRef.current) setReviewSnapshot(formValues(formRef.current));
  };

  const draftIndicator = !isEdit && draft.savedAt ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
      <Info className="h-3.5 w-3.5" aria-hidden />
      {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Salvo às ${formatDraftTime(draft.savedAt)} neste navegador`}
    </span>
  ) : null;

  const duplicatePanel = (where: "step" | "review") =>
    dupWarning ? (
      <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
        <p className="flex items-start gap-2">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>Já existe um lead nesta empresa</strong> com este {dupWarning.matchedBy === "cpf" ? "CPF" : dupWarning.matchedBy === "email" ? "e-mail" : "documento"}:{" "}
            <strong>{dupWarning.name}</strong>.{" "}
            {isEdit
              ? "Salvar com estes dados pode conflitar com esse lead — confira antes de confirmar."
              : "Ao confirmar, o cadastro atualiza esse lead em vez de criar um duplicado."}{" "}
            <a className="underline" href={`/leads/${dupWarning.leadId}`} target="_blank" rel="noreferrer">
              Abrir o lead existente
            </a>
          </span>
        </p>
        {where === "review" && <p className="mt-1 text-xs text-amber-200/80">Se não for a mesma pessoa, volte à etapa de identificação e corrija o documento.</p>}
      </div>
    ) : null;

  const renderCustomField = (field: CustomField) => {
    const current = initial?.metadata?.[field.key];
    const fieldName = `metadata_${field.key}`;
    // Componente do design system adequado ao tipo do campo (schema efetivo
    // lead_fields+legado). O erro do wizard aparece no <FieldError> abaixo.
    return (
      <div key={field.key}>
        <DynamicFieldInput field={field} value={current} />
        <FieldError name={fieldName} />
      </div>
    );
  };

  const reviewRows: { label: string; value: string; stepId: string }[] = [
    { label: "Empresa", value: companies.find((c) => c.id === (reviewSnapshot.company_id ?? companyId))?.name ?? "—", stepId: "contexto" },
    { label: "Nicho", value: niche?.name ?? niches.find((n) => n.id === (reviewSnapshot.niche_id ?? nicheId))?.name ?? "—", stepId: "contexto" },
    { label: "Nome", value: reviewSnapshot.name ?? initial?.name ?? "—", stepId: "dados" },
    {
      label: "Etapa no funil",
      value: stages.find((s) => s.key === reviewSnapshot.status)?.label ?? (reviewSnapshot.status ? reviewSnapshot.status : stages[0]?.label ?? "—"),
      stepId: "dados",
    },
    { label: "E-mail", value: reviewSnapshot.email || "—", stepId: "contato" },
    { label: "Telefone / WhatsApp", value: reviewSnapshot.phone || "—", stepId: "contato" },
    { label: "CPF", value: reviewSnapshot.cpf ? maskCpf(reviewSnapshot.cpf) : "—", stepId: "documentos" },
    { label: "Documento", value: reviewSnapshot.document || "—", stepId: "documentos" },
    ...customFields.map((f) => ({
      label: f.label,
      value: reviewSnapshot[`metadata_${f.key}`] ? formatMetadataValue(reviewSnapshot[`metadata_${f.key}`] === "true" ? true : reviewSnapshot[`metadata_${f.key}`]) : "—",
      stepId: fieldStepMap[`metadata_${f.key}`] ?? "revisao",
    })),
    { label: "Origem", value: reviewSnapshot.source ?? "manual", stepId: "organizacao" },
    { label: "Responsável", value: reviewSnapshot.assigned_to || "—", stepId: "organizacao" },
    { label: "Score", value: reviewSnapshot.score ? `${reviewSnapshot.score}` : "Automático", stepId: "organizacao" },
    { label: "Observações", value: reviewSnapshot.notes || "—", stepId: "observacoes" },
  ];

  // Um painel por etapa, na MESMA ordem de `steps` (contrato do WizardShell).
  // O input hidden de edicao vai DENTRO do primeiro painel para nao deslocar os indices.
  const panels = [
    <div key="contexto" className="grid gap-4 sm:grid-cols-2">
      {isEdit && <input type="hidden" name="lead_id" value={initial!.id} />}
      <div>
        <label className="field-label" htmlFor="company_id">
          Empresa <span className="text-red-300">*</span>
        </label>
        <select id="company_id" name="company_id" className="field-input" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="" disabled>Selecione…</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <FieldHelp>A empresa define o escopo de deduplicação (CPF/e-mail repetido só na mesma empresa).</FieldHelp>
        <FieldError name="company_id" />
      </div>
      <div>
        <label className="field-label" htmlFor="niche_id">
          Nicho <span className="text-red-300">*</span>
        </label>
        <select
          id="niche_id"
          name="niche_id"
          className="field-input"
          value={nicheId}
          onChange={(e) => {
            setNicheId(e.target.value);
            setDupWarning(null);
          }}
        >
          <option value="" disabled>Selecione…</option>
          {niches.map((n) => (
            <option key={n.id} value={n.id}>{n.name}</option>
          ))}
        </select>
        <FieldHelp>Os campos extras e as etapas do funil vêm do nicho escolhido.</FieldHelp>
        <FieldError name="niche_id" />
      </div>
    </div>,

    <div key="dados" className="grid gap-4 sm:grid-cols-2">
      <div>
        <TextInput id="lead-name" name="name" label="Nome completo" required defaultValue={initial?.name ?? ""} placeholder="Nome do lead / player" autoComplete="name" />
        <FieldError name="name" />
      </div>
      <div>
        <label className="field-label" htmlFor="status">Etapa no funil</label>
        <select id="status" name="status" className="field-input" defaultValue={initial?.status ?? ""}>
          {!isEdit && <option value="">(primeira etapa do nicho)</option>}
          {stages.map((s) => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
        <FieldHelp>Deixe a primeira etapa se o lead acabou de chegar.</FieldHelp>
        <FieldError name="status" />
      </div>
    </div>,

    <div key="contato" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <EmailInput id="lead-email" name="email" label="E-mail" defaultValue={initial?.email ?? ""} placeholder="nome@exemplo.com" />
          <FieldHelp>Usado para campanhas por e-mail e para não duplicar o lead.</FieldHelp>
          <FieldError name="email" />
        </div>
        <div>
          <PhoneInput
            id="lead-phone"
            name="phone"
            label="Telefone / WhatsApp"
            placeholder="(11) 99999-0000"
            value={phone}
            onChange={(e) => setPhone(formatPhoneInput(e.target.value))}
          />
          <FieldHelp>Com DDD. Para WhatsApp internacional, comece com +55.</FieldHelp>
          <FieldError name="phone" />
        </div>
      </div>
      {duplicatePanel("step")}
    </div>,

    <div key="documentos" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="lead-cpf">CPF</label>
          <input
            id="lead-cpf"
            name="cpf"
            className="field-input"
            placeholder="000.000.000-00"
            inputMode="numeric"
            autoComplete="off"
            value={cpf}
            onChange={(e) => {
              setCpf(formatCpfInput(e.target.value));
              setDupWarning(null);
            }}
          />
          <FieldHelp>Só números conferidos na hora. É a chave principal contra duplicados.</FieldHelp>
          <FieldError name="cpf" />
        </div>
        <div>
          <label className="field-label" htmlFor="lead-document">Documento (alternativo)</label>
          <input id="lead-document" name="document" defaultValue={initial?.document ?? ""} className="field-input" placeholder="RG, passaporte, ID do jogador…" />
          <FieldHelp>Use quando não houver CPF (ex.: jogador estrangeiro).</FieldHelp>
          <FieldError name="document" />
        </div>
      </div>
      {duplicatePanel("step")}
    </div>,

    ...nicheChunks.map((chunk, chunkIdx) => (
      <div key={`nicho-${chunkIdx}`}>
        <fieldset className="rounded-2xl border border-dashed border-zinc-700 p-4">
          <legend className="px-2 text-xs font-bold tracking-wide text-zinc-400 uppercase">
            <Shapes className="mr-1.5 inline h-3.5 w-3.5 -translate-y-px text-blue-300" aria-hidden />
            Campos do nicho {niche?.name}
            {nicheChunks.length > 1 ? ` (${chunkIdx + 1}/${nicheChunks.length})` : ""}
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">{chunk.map(renderCustomField)}</div>
        </fieldset>
      </div>
    )),

    <div key="organizacao" className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="field-label" htmlFor="lead-source">Origem</label>
        <select id="lead-source" name="source" className="field-input" defaultValue={initial?.source ?? "manual"}>
          {SOURCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
          {initial?.source && !SOURCE_OPTIONS.some((o) => o.value === initial.source) && <option value={initial.source}>{initial.source}</option>}
        </select>
        <FieldError name="source" />
      </div>
      <div>
        <label className="field-label" htmlFor="lead-score">Score (0–100)</label>
        <input id="lead-score" name="score" type="number" min={0} max={100} defaultValue={initial?.score ? String(initial.score) : ""} className="field-input" placeholder="Automático" />
        <FieldHelp>Deixe vazio: calculamos pelo contato preenchido (e-mail, telefone, CPF, primeiro depósito…).</FieldHelp>
        <FieldError name="score" />
      </div>
      <div className="sm:col-span-2">
        <TextField name="assigned_to" defaultValue={initial?.assignedTo ?? ""} fullWidth>
          <Label>Responsável</Label>
          <Input placeholder="operador@empresa.com" autoComplete="off" />
        </TextField>
        <FieldError name="assigned_to" />
      </div>
    </div>,

    <div key="observacoes">
      <label className="field-label" htmlFor="notes">Observações</label>
      <textarea id="notes" name="notes" rows={4} defaultValue={initial?.notes ?? ""} className="field-input" placeholder="Contexto, próxima ação, preferências do player…" />
      <FieldHelp>Opcional. Fica visível para a equipe na timeline do lead.</FieldHelp>
      <FieldError name="notes" />
    </div>,

    <div key="revisao" className="space-y-4">
      {duplicatePanel("review")}
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        {reviewRows.map((row) => (
          <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
            <dt className="text-zinc-400">{row.label}</dt>
            <dd className="min-w-0 text-right font-medium break-words text-zinc-100">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-zinc-500">
        {isEdit
          ? "Confira os dados e confirme. Campos do nicho ficam salvos em metadata."
          : "Ao confirmar, se já houver lead nesta empresa com o mesmo CPF, e-mail ou documento, ele será atualizado (não duplicado). O score vazio é calculado automaticamente."}
      </p>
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
        analyticsFormId="lead"
        initialStep={draft.restoredStep}
        submitLabel={isEdit ? "Salvar alterações" : "Confirmar cadastro"}
        pending={pending}
        pendingLabel="Salvando…"
        cancelHref={isEdit ? `/leads/${initial!.id}` : "/leads"}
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
