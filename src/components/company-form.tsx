"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Input, Label, TextField } from "@heroui/react";
import { Info } from "lucide-react";
import type { Company, Niche } from "@/db/schema";
import { checkSlugAvailabilityAction, createCompanyAction, updateCompanyAction } from "@/app/actions";
import type { FormState } from "@/lib/form-state";
import { companyCreateSchema, slugify } from "@/lib/validators";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors } from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";

const initialState: FormState = {};

interface CompanyFormProps {
  niches: Pick<Niche, "id" | "name">[];
  initial?: Company;
  initialNicheIds?: string[];
}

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

export function CompanyForm({ niches, initial, initialNicheIds = [] }: CompanyFormProps) {
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(isEdit ? updateCompanyAction : createCompanyAction, initialState);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [nameValue, setNameValue] = useState(initial?.name ?? "");
  const [slugValue, setSlugValue] = useState(initial?.slug ?? "");
  const [slugTaken, setSlugTaken] = useState(false);
  const [reviewSnapshot, setReviewSnapshot] = useState<Record<string, string>>({});
  const [reviewNiches, setReviewNiches] = useState<string[]>(initialNicheIds);

  const draft = useWizardDraft({ draftKey: isEdit ? null : "crm-multi:company:novo:v1", formRef });

  // Sincroniza campos controlados apos restaurar rascunho.
  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const v = formValues(formRef.current);
    if (v.name != null) setNameValue(v.name);
    if (v.slug != null) setSlugValue(v.slug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  const candidateSlug = slugify(slugValue.trim() || nameValue.trim() || "");

  // Checagem assincrona de slug (debounce), ignorando o proprio slug na edicao.
  useEffect(() => {
    if (!candidateSlug || (isEdit && candidateSlug === initial?.slug)) {
      setSlugTaken(false);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await checkSlugAvailabilityAction({ kind: "company", slug: candidateSlug });
        setSlugTaken(!result.available);
      } catch {
        setSlugTaken(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [candidateSlug, isEdit, initial?.slug]);

  const validateStep = async (stepId: string, form: HTMLFormElement): Promise<WizardFieldErrors> => {
    const v = formValues(form);
    if (stepId === "empresa") {
      const errs = errorsFromZod(
        companyCreateSchema
          .pick({ name: true, slug: true, legal_name: true, domain: true, status: true })
          .safeParse({ name: v.name, slug: v.slug || undefined, legal_name: v.legal_name || undefined, domain: v.domain || undefined, status: v.status || undefined }),
      );
      if (v.domain?.trim() && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.domain.trim()) && !errs.domain) {
        errs.domain = "Informe um domínio válido (ex.: startz.example), sem http://";
      }
      if (slugTaken && !errs.slug) errs.slug = `O slug “${candidateSlug}” já está em uso por outra empresa.`;
      return errs;
    }
    if (stepId === "revisao") {
      return validateStep("empresa", form);
    }
    return {};
  };

  const handleStepChange = (index: number, stepId: string) => {
    if (!isEdit) draft.recordStep(index);
    if (stepId === "revisao" && formRef.current) {
      const fd = new FormData(formRef.current);
      setReviewSnapshot(formValues(formRef.current));
      setReviewNiches(fd.getAll("niche_ids").filter((x): x is string => typeof x === "string"));
    }
  };

  const draftIndicator = !isEdit && draft.savedAt ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
      <Info className="h-3.5 w-3.5" aria-hidden />
      {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Salvo às ${formatDraftTime(draft.savedAt)} neste navegador`}
    </span>
  ) : null;

  const steps = useMemo(
    () => [
      { id: "empresa", title: "Empresa", description: "Nome e endereço público da operação. O slug pode ficar vazio — geramos do nome." },
      { id: "nichos", title: "Nichos", description: "Quais nichos esta empresa opera. Você pode mudar depois." },
      { id: "revisao", title: "Revisão", description: "Confira antes de confirmar." },
    ],
    [],
  );

  const panels = [
    <div key="empresa" className="grid gap-4 sm:grid-cols-2">
      {isEdit && <input type="hidden" name="company_id" value={initial!.id} />}
      <div>
        <label className="field-label" htmlFor="company-name">Nome da empresa <span className="text-red-300">*</span></label>
        <input id="company-name" name="name" value={nameValue} onChange={(e) => setNameValue(e.target.value)} className="field-input" placeholder="Startz Ops" autoComplete="organization" />
        <FieldError name="name" />
      </div>
      <div>
        <label className="field-label" htmlFor="company-slug">Slug (vazio = gera do nome)</label>
        <input id="company-slug" name="slug" value={slugValue} onChange={(e) => setSlugValue(e.target.value)} className="field-input" placeholder="startz-ops" autoComplete="off" />
        
        <FieldHelp>
          Endereço público: <span className="font-mono">{candidateSlug ? `/companies/${candidateSlug}` : "/companies/…"}</span>
          {candidateSlug && (isEdit && candidateSlug === initial?.slug ? " (atual)" : slugTaken ? " — já em uso" : " — disponível")}
        </FieldHelp>
        <FieldError name="slug" />
      </div>
      <div>
        <TextField name="legal_name" defaultValue={initial?.legalName ?? ""} fullWidth>
          <Label>Razão social</Label>
          <Input placeholder="Startz Operações LTDA" autoComplete="organization" />
        </TextField>
        <FieldError name="legal_name" />
      </div>
      <div>
        <TextField name="domain" defaultValue={initial?.domain ?? ""} fullWidth>
          <Label>Domínio</Label>
          <Input placeholder="startz.example" inputMode="url" autoComplete="url" />
        </TextField>
        <FieldHelp>Sem http:// e sem www — só o domínio, como no exemplo.</FieldHelp>
        <FieldError name="domain" />
      </div>
      <div className="sm:col-span-2">
        <label className="field-label" htmlFor="company_status">Status</label>
        <select id="company_status" name="status" className="field-input" defaultValue={initial?.status ?? "active"}>
          <option value="active">Ativa</option>
          <option value="paused">Pausada</option>
          <option value="ended">Encerrada</option>
        </select>
        <FieldHelp>Empresa pausada some das opções de campanhas/leads, mas os dados ficam.</FieldHelp>
        <FieldError name="status" />
      </div>
    </div>,

    <div key="nichos">
      {niches.length === 0 ? (
        <p className="text-sm text-zinc-400">
          Nenhum nicho cadastrado ainda. Você pode salvar a empresa assim e vincular nichos depois — ou{" "}
          <a className="underline" href="/niches">cadastrar um nicho agora</a>.
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {niches.map((niche) => (
            <label key={niche.id} className="flex cursor-pointer items-center gap-3 rounded-xl bg-zinc-800/50 px-3 py-2.5 text-sm">
              <input type="checkbox" name="niche_ids" value={niche.id} defaultChecked={initialNicheIds.includes(niche.id)} className="h-4 w-4 accent-blue-500" />
              {niche.name}
            </label>
          ))}
        </div>
      )}
      <FieldHelp>Leads e campanhas desta empresa serão restritos aos nichos marcados.</FieldHelp>
    </div>,

    <div key="revisao" className="space-y-3">
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        {[
          ["Nome", reviewSnapshot.name ?? initial?.name ?? "—"],
          ["Slug", reviewSnapshot.slug || candidateSlug || "—"],
          ["Razão social", reviewSnapshot.legal_name || "—"],
          ["Domínio", reviewSnapshot.domain || "—"],
          ["Status", reviewSnapshot.status ?? initial?.status ?? "active"],
          ["Nichos", reviewNiches.length ? reviewNiches.map((id) => niches.find((n) => n.id === id)?.name ?? id).join(", ") : "Nenhum (vincule depois)"],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words text-zinc-100">{value}</dd>
          </div>
        ))}
      </dl>
      {reviewNiches.length === 0 && niches.length > 0 && (
        <p className="text-xs text-amber-200/90">Sem nichos vinculados, a empresa não aparece em campanhas de nicho específico até você vincular ao menos um.</p>
      )}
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
        validateStep={validateStep}
        fieldStepMap={{ name: "empresa", slug: "empresa", legal_name: "empresa", domain: "empresa", status: "empresa", niche_ids: "nichos" }}
        serverErrors={state.fieldErrors}
        submitError={state.error}
        analyticsFormId="company"
        initialStep={draft.restoredStep}
        submitLabel={isEdit ? "Salvar empresa" : "Confirmar cadastro"}
        pending={pending}
        pendingLabel="Salvando…"
        cancelHref="/companies"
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
