"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Input, Label, TextField } from "@heroui/react";
import { Info } from "lucide-react";
import { checkUserEmailAction, createUserAction } from "@/app/auth-actions";
import type { FormState } from "@/lib/form-state";
import { createUserSchema } from "@/lib/validators";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors } from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";

const initialState: FormState = {};

const ROLE_DESCRIPTIONS: Record<string, string> = {
  admin: "Acesso total: usuários, empresas, nichos, campanhas e exclusões.",
  operator: "Leads, pipeline e campanhas. Nichos/empresas somente leitura.",
  viewer: "Somente leitura em tudo — não cria nem edita.",
};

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

/** Forca simples (0-4): comprimento + mistura de tipos. So orientacao visual. */
function passwordStrength(pw: string): { score: number; label: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  const label = pw.length === 0 ? "" : score <= 1 ? "Fraca" : score === 2 ? "Razoável" : score === 3 ? "Boa" : "Forte";
  return { score, label };
}

export function UserCreateForm({ companies }: { companies: { id: string; name: string }[] }) {
  const [state, formAction, pending] = useActionState(createUserAction, initialState);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [emailValue, setEmailValue] = useState("");
  const [emailTaken, setEmailTaken] = useState(false);
  const [roleValue, setRoleValue] = useState("operator");
  const [passwordValue, setPasswordValue] = useState("");
  const [reviewSnapshot, setReviewSnapshot] = useState<Record<string, string>>({});

  // A senha NUNCA entra no rascunho (useWizardDraft exclui *password*); nome/e-mail/perfil/empresa sim.
  const draft = useWizardDraft({ draftKey: "crm-multi:user:novo:v1", formRef });

  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const v = formValues(formRef.current);
    if (v.email != null) setEmailValue(v.email);
    if (v.role) setRoleValue(v.role);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  useEffect(() => {
    const email = emailValue.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setEmailTaken(false);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await checkUserEmailAction(email);
        setEmailTaken(!result.available);
      } catch {
        setEmailTaken(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [emailValue]);

  const strength = passwordStrength(passwordValue);

  const validateStep = async (stepId: string, form: HTMLFormElement): Promise<WizardFieldErrors> => {
    const v = formValues(form);
    if (stepId === "dados") {
      const errs = errorsFromZod(
        createUserSchema.pick({ name: true, email: true }).safeParse({ name: v.name, email: v.email }),
      );
      if (emailTaken && !errs.email) errs.email = "Este e-mail já é usado por outro usuário. Confira ou use outro endereço.";
      return errs;
    }
    if (stepId === "acesso") {
      return errorsFromZod(
        createUserSchema.pick({ role: true, company_id: true }).safeParse({ role: v.role, company_id: v.company_id || "" }),
      );
    }
    if (stepId === "senha") {
      return errorsFromZod(createUserSchema.pick({ password: true }).safeParse({ password: v.password }));
    }
    if (stepId === "revisao") {
      for (const id of ["dados", "acesso", "senha"]) {
        const errs = await validateStep(id, form);
        if (Object.keys(errs).length) return errs;
      }
    }
    return {};
  };

  const handleStepChange = (index: number, stepId: string) => {
    draft.recordStep(index);
    if (stepId === "revisao" && formRef.current) setReviewSnapshot(formValues(formRef.current));
  };

  const draftIndicator = draft.savedAt ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
      <Info className="h-3.5 w-3.5" aria-hidden />
      {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Dados salvos às ${formatDraftTime(draft.savedAt)} (senha fora do rascunho)`}
    </span>
  ) : null;

  const steps = useMemo(
    () => [
      { id: "dados", title: "Dados", description: "Nome e e-mail de login da pessoa." },
      { id: "acesso", title: "Acesso", description: "Perfil e empresa que esta conta enxerga." },
      { id: "senha", title: "Senha inicial", description: "A pessoa pode trocar depois em “Meu perfil”." },
      { id: "revisao", title: "Revisão", description: "Confira antes de criar a conta." },
    ],
    [],
  );

  const companyName = (id?: string) => companies.find((c) => c.id === id)?.name ?? "Todas as empresas";

  const panels = [
    <div key="dados" className="grid gap-4 sm:grid-cols-2">
      <div>
        <TextField name="name" isRequired fullWidth>
          <Label>Nome completo <span className="text-red-300">*</span></Label>
          <Input placeholder="Nome da pessoa" autoComplete="off" />
        </TextField>
        <FieldError name="name" />
      </div>
      <div>
        <label className="field-label" htmlFor="new-user-email">E-mail (login) <span className="text-red-300">*</span></label>
        <input
          id="new-user-email"
          name="email"
          type="email"
          value={emailValue}
          onChange={(e) => setEmailValue(e.target.value)}
          className="field-input"
          placeholder="pessoa@empresa.com"
          autoComplete="off"
          inputMode="email"
        />
        <FieldHelp>Será o usuário de acesso ao painel. Não pode repetir outra conta.</FieldHelp>
        <FieldError name="email" />
      </div>
    </div>,

    <div key="acesso" className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="field-label" htmlFor="new-user-role">Perfil <span className="text-red-300">*</span></label>
        <select id="new-user-role" name="role" className="field-input" value={roleValue} onChange={(e) => setRoleValue(e.target.value)}>
          <option value="admin">Administrador — acesso total</option>
          <option value="operator">Operador — leads e pipeline</option>
          <option value="viewer">Visualizador — somente leitura</option>
        </select>
        <FieldHelp>{ROLE_DESCRIPTIONS[roleValue]}</FieldHelp>
        <FieldError name="role" />
      </div>
      <div>
        <label className="field-label" htmlFor="new-user-company">Empresa (opcional)</label>
        <select id="new-user-company" name="company_id" className="field-input" defaultValue="">
          <option value="">Todas as empresas</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <FieldHelp>Se uma empresa for escolhida, esta conta só enxerga os leads dela.</FieldHelp>
        <FieldError name="company_id" />
      </div>
    </div>,

    <div key="senha" className="max-w-md space-y-2">
      <TextField name="password" type="password" isRequired fullWidth>
        <Label>Senha inicial <span className="text-red-300">*</span></Label>
        <Input type="password" placeholder="Mínimo 8 caracteres" autoComplete="new-password" onChange={(e) => setPasswordValue(e.target.value)} />
      </TextField>
      <div aria-live="polite">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${strength.score <= 1 ? "bg-red-400" : strength.score === 2 ? "bg-amber-400" : "bg-emerald-400"}`}
            style={{ width: `${passwordValue ? Math.max(12, strength.score * 25) : 0}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          {passwordValue ? `Força: ${strength.label}. ` : ""}Use 12+ caracteres com maiúsculas, números e símbolos quando possível. A senha nunca é salva no rascunho do navegador.
        </p>
      </div>
      <FieldError name="password" />
    </div>,

    <div key="revisao">
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        {[
          ["Nome", reviewSnapshot.name || "—"],
          ["E-mail", reviewSnapshot.email || "—"],
          ["Perfil", reviewSnapshot.role === "admin" ? "Administrador" : reviewSnapshot.role === "viewer" ? "Visualizador" : "Operador"],
          ["Empresa", companyName(reviewSnapshot.company_id || undefined)],
          ["Senha", "•••••••• (definida na etapa anterior)"],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words text-zinc-100">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-zinc-500">Ao confirmar, nenhum e-mail é enviado automaticamente: avise a pessoa do acesso pelos seus canais.</p>
    </div>,
  ];

  return (
    <>
      {state.error && !state.fieldErrors && (
        <Alert status="danger" className="mb-5">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível criar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}
      <WizardShell
        steps={steps}
        action={formAction}
        formRef={formRef}
        validateStep={validateStep}
        fieldStepMap={{ name: "dados", email: "dados", role: "acesso", company_id: "acesso", password: "senha" }}
        serverErrors={state.fieldErrors}
        submitError={state.error}
        analyticsFormId="user"
        initialStep={draft.restoredStep}
        submitLabel="Criar usuário"
        pending={pending}
        pendingLabel="Criando…"
        cancelHref="/settings/users"
        draftIndicator={draftIndicator}
        onSaveDraft={() => draft.saveNow()}
        onStepChange={handleStepChange}
        onSubmitConfirmed={() => draft.clearDraft()}
      >
        {panels}
      </WizardShell>
    </>
  );
}
