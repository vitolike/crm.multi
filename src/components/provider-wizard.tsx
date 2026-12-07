"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  PlugZap,
  Unplug,
  XCircle,
} from "lucide-react";
import {
  disconnectProviderAction,
  saveProviderConnectionAction,
  type ProviderActionResult,
} from "@/app/integrations/actions";
import {
  CHANNEL_LABELS,
  STATUS_LABELS,
  fieldByKey,
  type IntegrationStatus,
  type ProviderDefinition,
} from "@/lib/integrations/registry";
import { FieldError, WizardShell, type WizardFieldErrors, type WizardStepDef } from "@/components/wizard/wizard-shell";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ProviderWizard({
  provider,
  companyId,
  companyName,
  initialStatus,
  initialLastError,
  publicConfig,
  hasSavedSecrets,
  canManage,
}: {
  provider: ProviderDefinition;
  companyId: string;
  companyName: string | null;
  initialStatus: IntegrationStatus;
  initialLastError: string | null;
  publicConfig: Record<string, string>;
  hasSavedSecrets: Record<string, boolean>;
  canManage: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...publicConfig }));
  const [feedback, setFeedback] = useState<ProviderActionResult | null>(null);
  const [busy, setBusy] = useState<"draft" | "test" | "disconnect" | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showForm, setShowForm] = useState(initialStatus !== "connected");
  const [shellKey, setShellKey] = useState(0);

  const steps: WizardStepDef[] = useMemo(
    () =>
      provider.wizardSteps.map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
      })),
    [provider.wizardSteps],
  );

  const summary = useMemo(
    () =>
      provider.fields.map((field) => {
        const value = (values[field.key] ?? publicConfig[field.key] ?? "").trim();
        if (field.secret) {
          return { field, display: value ? "•••••••• (novo)" : hasSavedSecrets[field.key] ? "•••••••• (salvo)" : "não informado" };
        }
        return { field, display: value || "—" };
      }),
    [provider.fields, values, publicConfig, hasSavedSecrets],
  );

  /** Validação por campo da etapa (espelha validateShape do servidor). */
  function validateStep(stepId: string): WizardFieldErrors {
    const errs: WizardFieldErrors = {};
    const stepDef = provider.wizardSteps.find((s) => s.id === stepId);
    if (!stepDef) return errs;
    for (const key of stepDef.fields) {
      const field = fieldByKey(provider, key);
      if (!field) continue;
      const value = (values[key] ?? "").trim();
      const keptSecret = field.secret && hasSavedSecrets[key] && !value;
      if (field.required && !value && !keptSecret) {
        errs[key] = `Preencha "${field.label}".`;
        continue;
      }
      if (value && field.type === "email" && !EMAIL_RE.test(value)) {
        errs[key] = `"${field.label}" não é um e-mail válido.`;
      }
      if (value && key === "port" && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)) {
        errs[key] = "Porta inválida (1–65535).";
      }
      if (provider.id === "brevo" && value && key === "senderId" && value.length > 11) {
        errs[key] = "O remetente SMS tem no máximo 11 caracteres.";
      }
    }
    // Regras cruzadas (mesmas do servidor em integrations/actions validateShape)
    if (provider.id === "smtp" && stepDef.fields.includes("pass")) {
      const user = (values.user ?? publicConfig.user ?? "").trim();
      const pass = (values.pass ?? "").trim();
      if (user && !pass && !hasSavedSecrets.pass) {
        errs.pass = "Informe a senha SMTP (ou limpe o usuário).";
      }
    }
    if (provider.id === "twilio" && stepDef.fields.includes("fromNumber")) {
      const from = (values.fromNumber ?? publicConfig.fromNumber ?? "").trim();
      const msid = (values.messagingServiceSid ?? publicConfig.messagingServiceSid ?? "").trim();
      if (!from && !msid) {
        errs.fromNumber = "Informe um número remetente Twilio ou um Messaging Service SID.";
      }
    }
    return errs;
  }

  async function run(mode: "draft" | "test") {
    setBusy(mode);
    setFeedback(null);
    try {
      const result = await saveProviderConnectionAction({
        companyId,
        providerId: provider.id,
        values,
        mode,
      });
      setFeedback(result);
      if (result.ok) {
        router.refresh();
        if (mode === "test") setShowForm(false);
      }
    } catch {
      setFeedback({ ok: false, message: "Erro inesperado. Tente novamente." });
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy("disconnect");
    setFeedback(null);
    try {
      const result = await disconnectProviderAction({ companyId, providerId: provider.id });
      setFeedback(result);
      if (result.ok) {
        setShowForm(true);
        setShellKey((k) => k + 1);
        router.refresh();
      }
    } catch {
      setFeedback({ ok: false, message: "Erro inesperado ao desconectar." });
    } finally {
      setBusy(null);
      setConfirmDisconnect(false);
    }
  }

  if (!canManage) {
    return (
      <div className="card-panel p-5 text-sm text-zinc-300">
        Apenas administradores e operadores configuram integrações. Você está como visualizador — peça a um
        administrador para conectar {provider.name} para {companyName ?? "esta empresa"}.
      </div>
    );
  }

  const panels = provider.wizardSteps.map((stepDef) => {
    const isReview = stepDef.fields.length === 0;
    if (isReview) {
      return (
        <div key={stepDef.id} className="space-y-4">
          <dl className="overflow-hidden rounded-2xl border border-white/[0.08]">
            {summary.map(({ field, display }) => (
              <div key={field.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-4 py-2.5 last:border-0">
                <dt className="text-sm text-zinc-400">{field.label}</dt>
                <dd className="font-mono text-sm text-zinc-100 break-all">{display}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-zinc-400">
            <strong className="text-zinc-200">Testar e conectar</strong> valida as credenciais contra a API do
            provedor e salva a conexão para {CHANNEL_LABELS[provider.channel]} desta empresa. Se outros
            provedores do mesmo canal estiverem conectados, este entra na ordem do catálogo — em erro
            transitório (timeout/429/5xx) o próximo provedor é tentado automaticamente.
          </p>
          <p className="text-sm text-zinc-500">
            Prefere terminar depois? Use <strong>Salvar rascunho</strong> no rodapé — as credenciais ficam salvas
            (criptografadas) como “Em configuração” e você retoma daqui.
          </p>
        </div>
      );
    }
    return (
      <div key={stepDef.id} className="space-y-4">
        {stepDef.fields.map((key) => {
          const field = fieldByKey(provider, key);
          if (!field) return null;
          const inputId = `wiz-${provider.id}-${key}`;
          const savedSecret = field.secret && hasSavedSecrets[key];
          return (
            <div key={key}>
              <label className="field-label" htmlFor={inputId}>
                {field.label}
                {field.required ? <span className="text-red-300"> *</span> : null}
              </label>
              {field.type === "select" ? (
                <select
                  id={inputId}
                  name={key}
                  className="field-input"
                  value={values[key] ?? publicConfig[key] ?? field.options?.[0]?.value ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={inputId}
                  name={key}
                  type={field.type === "number" ? "number" : field.type}
                  className="field-input"
                  value={values[key] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                  placeholder={savedSecret ? "•••••••• salvo — deixe vazio para manter" : field.placeholder}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={field.help ? `${inputId}-help` : undefined}
                />
              )}
              {field.help && (
                <p id={`${inputId}-help`} className="mt-1 text-xs text-zinc-500">{field.help}</p>
              )}
              {savedSecret && key !== "pass" && (
                <p className="mt-1 text-xs text-emerald-300">Um valor já está salvo e criptografado.</p>
              )}
              <FieldError name={key} />
            </div>
          );
        })}
      </div>
    );
  });

  return (
    <div className="space-y-4">
      {/* Status atual / gerenciar */}
      <section className="card-panel p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-bold">Status atual</h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              initialStatus === "connected"
                ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                : initialStatus === "error"
                  ? "border-red-400/30 bg-red-400/10 text-red-300"
                  : initialStatus === "configuring"
                    ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                    : "border-white/10 bg-white/[0.04] text-zinc-300"
            }`}
          >
            {initialStatus === "connected" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : initialStatus === "error" ? <XCircle className="h-3.5 w-3.5" aria-hidden /> : <PlugZap className="h-3.5 w-3.5" aria-hidden />}
            {STATUS_LABELS[initialStatus]} · {companyName ?? "empresa"}
          </span>
          {initialStatus === "connected" && (
            <span className="text-xs text-zinc-500">Para trocar as credenciais, preencha o wizard abaixo e teste de novo.</span>
          )}
          <span className="ml-auto flex gap-2">
            {initialStatus === "connected" && !showForm && (
              <button type="button" className="btn-ghost-native min-h-9 px-3 text-sm" onClick={() => setShowForm(true)}>
                Atualizar credenciais
              </button>
            )}
            {initialStatus !== "not_connected" && (
              confirmDisconnect ? (
                <>
                  <button
                    type="button"
                    className="btn-danger-native min-h-9 px-3 text-sm disabled:opacity-50"
                    onClick={disconnect}
                    disabled={busy !== null}
                  >
                    {busy === "disconnect" ? "Desconectando…" : "Confirmar desconexão"}
                  </button>
                  <button type="button" className="btn-ghost-native min-h-9 px-3 text-sm" onClick={() => setConfirmDisconnect(false)}>
                    Manter
                  </button>
                </>
              ) : (
                <button type="button" className="btn-ghost-native min-h-9 px-3 text-sm text-red-300" onClick={() => setConfirmDisconnect(true)}>
                  <Unplug className="h-4 w-4" aria-hidden /> Desconectar
                </button>
              )
            )}
          </span>
        </div>
        {initialStatus === "error" && initialLastError && (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> <span>{initialLastError}</span>
          </p>
        )}
      </section>

      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
            feedback.ok
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
              : "border-red-400/30 bg-red-400/10 text-red-200"
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          <span>{feedback.message}</span>
        </div>
      )}

      {showForm && (
        <section className="card-panel p-5 sm:p-6">
          <WizardShell
            key={shellKey}
            steps={steps}
            validateStep={(stepId) => validateStep(stepId)}
            analyticsFormId={`provider:${provider.id}`}
            submitError={feedback && !feedback.ok ? feedback.message : undefined}
            submitLabel="Testar e conectar"
            pending={busy === "test"}
            pendingLabel="Testando…"
            cancelHref={`/integrations${companyId ? `?company_id=${companyId}` : ""}`}
            onSaveDraft={() => void run("draft")}
            onFinalSubmit={() => run("test")}
          >
            {panels}
          </WizardShell>

          <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/[0.06] pt-4 text-xs text-zinc-500">
            <a href={provider.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-300 hover:underline">
              Documentação do provedor <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
            {provider.consoleUrl && (
              <a href={provider.consoleUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-300 hover:underline">
                Abrir console para criar a credencial <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
            <span>
              Segredos são criptografados (AES-256-GCM) e nunca são exibidos de volta.{" "}
              <Link href={`/integrations${companyId ? `?company_id=${companyId}` : ""}`} className="text-blue-300 hover:underline">
                Voltar ao catálogo
              </Link>
            </span>
          </p>
        </section>
      )}
    </div>
  );
}
