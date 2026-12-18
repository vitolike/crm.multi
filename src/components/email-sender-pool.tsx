"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Power,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  deleteEmailSenderAction,
  importLegacyEmailSendersAction,
  saveEmailSenderAction,
  toggleEmailSenderAction,
} from "@/app/integrations/actions";
import {
  EmailInput,
  NumberInput,
  PasswordInput,
  SelectInput,
  SwitchInput,
  TextInput,
} from "@/components/form-fields";
import {
  EMAIL_POOL_PROVIDER_IDS,
  EMAIL_QUOTA_PERIOD_LABELS,
  type EmailQuotaPeriod,
  type EmailSenderAccountView,
} from "@/lib/email/sender-pool-domain";
import { PROVIDERS } from "@/lib/integrations/registry";

/**
 * Pool de envio de e-mail: várias contas (inclusive vários SMTPs) ativas ao
 * mesmo tempo, cada uma com a quantidade que aceita (cota) e o limite por
 * hora. As campanhas distribuem proporcionalmente à capacidade.
 */

const EMAIL_PROVIDERS = PROVIDERS.filter((p) =>
  (EMAIL_POOL_PROVIDER_IDS as readonly string[]).includes(p.id),
);

const BLOCKED_LABELS: Record<NonNullable<EmailSenderAccountView["blockedReason"]>, string> = {
  disabled: "Desativada no pool",
  not_connected: "Não conectada — teste a credencial",
  hourly_limit: "Limite da hora atingido — volta quando a janela liberar",
  quota: "Cota do período atingida",
};

interface FormState {
  accountId: string | null;
  providerId: string;
  label: string;
  values: Record<string, string>;
  sendingEnabled: boolean;
  sendQuota: string;
  sendQuotaPeriod: EmailQuotaPeriod;
  hourlyLimit: string;
}

const emptyForm = (): FormState => ({
  accountId: null,
  providerId: "smtp",
  label: "",
  values: { port: "587", secure: "starttls", region: "us-east-1" },
  sendingEnabled: true,
  sendQuota: "",
  sendQuotaPeriod: "day",
  hourlyLimit: "",
});

function parseLimit(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
}

function UsageBar({ used, limit, label }: { used: number; limit: number | null; label: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs text-zinc-400">
        <span>{label}</span>
        <span className="tabular-nums text-zinc-200">
          {used.toLocaleString("pt-BR")}
          {limit ? ` / ${limit.toLocaleString("pt-BR")}` : " · ilimitado"}
        </span>
      </div>
      {limit ? (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden>
          <div
            className={`h-full rounded-full ${pct >= 100 ? "bg-red-400" : pct >= 80 ? "bg-amber-400" : "bg-emerald-400"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function EmailSenderPool({
  companyId,
  companyName,
  canManage,
  accounts,
  tableMissing,
}: {
  companyId: string | null;
  companyName: string | null;
  canManage: boolean;
  accounts: EmailSenderAccountView[];
  tableMissing: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const activeCount = accounts.filter((a) => a.sendingEnabled && a.status === "connected").length;
  const totalHourly = accounts
    .filter((a) => a.sendingEnabled && a.status === "connected")
    .reduce((sum, a) => sum + (a.hourlyLimit ?? 0), 0);
  const hasUnlimitedHourly = accounts.some(
    (a) => a.sendingEnabled && a.status === "connected" && a.hourlyLimit == null,
  );

  async function run(key: string, fn: () => Promise<{ ok: boolean; message: string }>) {
    setBusy(key);
    setMessage(null);
    try {
      const result = await fn();
      setMessage({ ok: result.ok, text: result.message });
      router.refresh();
      return result;
    } catch {
      setMessage({ ok: false, text: "Erro inesperado. Tente novamente." });
      return null;
    } finally {
      setBusy(null);
    }
  }

  function openNew() {
    setMessage(null);
    setForm(emptyForm());
  }

  function openEdit(account: EmailSenderAccountView) {
    setMessage(null);
    setForm({
      accountId: account.id,
      providerId: account.providerId,
      label: account.label,
      values: { ...account.publicConfig },
      sendingEnabled: account.sendingEnabled,
      sendQuota: account.sendQuota?.toString() ?? "",
      sendQuotaPeriod: account.sendQuotaPeriod,
      hourlyLimit: account.hourlyLimit?.toString() ?? "",
    });
  }

  async function submit(mode: "draft" | "test") {
    if (!form || !companyId) return;
    const sendQuota = parseLimit(form.sendQuota);
    const hourlyLimit = parseLimit(form.hourlyLimit);
    if (Number.isNaN(sendQuota) || Number.isNaN(hourlyLimit)) {
      setMessage({ ok: false, text: "Cota e limite por hora devem ser números (ou vazios = ilimitado)." });
      return;
    }
    const result = await run(`save-${mode}`, () =>
      saveEmailSenderAction({
        companyId,
        accountId: form.accountId,
        providerId: form.providerId,
        label: form.label,
        values: form.values,
        sendingEnabled: form.sendingEnabled,
        sendQuota,
        sendQuotaPeriod: form.sendQuotaPeriod,
        hourlyLimit,
        mode,
      }),
    );
    if (result?.ok) setForm(null);
  }

  const formProvider = form ? EMAIL_PROVIDERS.find((p) => p.id === form.providerId) : undefined;

  return (
    <section aria-label="Pool de envio de e-mail" className="card-panel space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold text-zinc-50">
            <Gauge className="h-5 w-5 text-blue-300" aria-hidden />
            Pool de envio de e-mail
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] text-zinc-400">
            Várias contas enviando <strong className="text-zinc-200">ao mesmo tempo</strong> nas
            campanhas — inclusive vários SMTPs. Para cada conta você define a{" "}
            <strong className="text-zinc-200">quantidade que ela aceita</strong> (cota por dia,
            mês ou total) e o <strong className="text-zinc-200">limite por hora</strong>. O envio
            distribui proporcionalmente à capacidade e quem bate o limite sai da rotação até a
            janela liberar; as entregas esperam pendentes, sem falhar.
          </p>
          {accounts.length > 0 ? (
            <p className="mt-2 text-xs text-zinc-400">
              <strong className="text-zinc-100 tabular-nums">{activeCount}</strong> conta(s)
              ativa(s)
              {companyName ? <> em {companyName}</> : null}
              {" · capacidade somada: "}
              <strong className="text-zinc-100 tabular-nums">
                {hasUnlimitedHourly ? "ilimitada" : `${totalHourly.toLocaleString("pt-BR")}/hora`}
              </strong>
            </p>
          ) : null}
        </div>
        {canManage && companyId ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost-native min-h-10 px-3 text-sm"
              disabled={busy !== null}
              onClick={() =>
                run("import", () => importLegacyEmailSendersAction({ companyId }))
              }
            >
              {busy === "import" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Importar conexões atuais
            </button>
            <button
              type="button"
              className="btn-primary-native min-h-10 px-4 text-sm"
              disabled={busy !== null}
              onClick={openNew}
            >
              <Plus className="h-4 w-4" aria-hidden /> Adicionar conta
            </button>
          </div>
        ) : null}
      </div>

      {tableMissing ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200" role="status">
          Pool ainda não migrado: rode <span className="font-mono">npm run db:migrate</span>{" "}
          (migration 0016). Até lá as campanhas usam a conexão única do catálogo abaixo.
        </div>
      ) : null}

      {!companyId ? (
        <p className="text-sm text-zinc-400">
          Selecione uma empresa no topo para ver e configurar as contas de envio dela.
        </p>
      ) : accounts.length === 0 && !form ? (
        <p className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-sm text-zinc-400">
          Nenhuma conta no pool ainda — as campanhas usam a conexão única do catálogo (ou o{" "}
          <span className="font-mono">.env</span>). Adicione contas aqui ou importe as conexões
          atuais para ativar o envio simultâneo com cota e limite por hora.
        </p>
      ) : null}

      {message ? (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm ${
            message.ok
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
              : "border-red-400/30 bg-red-400/10 text-red-200"
          }`}
        >
          {message.text}
        </div>
      ) : null}

      {accounts.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {accounts.map((account) => (
            <article
              key={account.id}
              className={`rounded-2xl border p-4 ${
                account.sendingEnabled
                  ? "border-white/[0.08] bg-white/[0.03]"
                  : "border-white/[0.05] bg-white/[0.015] opacity-75"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-bold text-zinc-50">{account.label}</h3>
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-zinc-400">
                    <Mail className="h-3.5 w-3.5 text-blue-300" aria-hidden />
                    {account.providerName}
                    {account.publicConfig.fromEmail ? ` · ${account.publicConfig.fromEmail}` : ""}
                    {account.publicConfig.host ? ` · ${account.publicConfig.host}` : ""}
                  </p>
                </div>
                {account.status === "connected" ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Conectada
                  </span>
                ) : account.status === "error" ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-400/30 bg-red-400/10 px-2 py-0.5 text-[11px] font-semibold text-red-300">
                    <XCircle className="h-3.5 w-3.5" aria-hidden /> Erro
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    Em configuração
                  </span>
                )}
              </div>

              <div className="mt-3 space-y-2.5">
                <UsageBar
                  label="Última hora"
                  used={account.usedLastHour}
                  limit={account.hourlyLimit}
                />
                <UsageBar
                  label={`Cota ${EMAIL_QUOTA_PERIOD_LABELS[account.sendQuotaPeriod]}`}
                  used={account.usedInQuotaPeriod}
                  limit={account.sendQuota}
                />
              </div>

              {account.blockedReason ? (
                <p className="mt-2 flex items-center gap-1 text-xs text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {BLOCKED_LABELS[account.blockedReason]}
                </p>
              ) : (
                <p className="mt-2 text-xs text-emerald-300">Na rotação do pool</p>
              )}
              {account.status === "error" && account.lastError ? (
                <p className="mt-1 line-clamp-2 text-xs text-red-300" title={account.lastError}>
                  {account.lastError}
                </p>
              ) : null}

              {canManage && companyId ? (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-3">
                  <button
                    type="button"
                    className="btn-ghost-native min-h-9 px-2.5 text-xs"
                    disabled={busy !== null}
                    onClick={() =>
                      run(`toggle-${account.id}`, () =>
                        toggleEmailSenderAction({
                          companyId,
                          accountId: account.id,
                          enabled: !account.sendingEnabled,
                        }),
                      )
                    }
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden />
                    {account.sendingEnabled ? "Desativar" : "Ativar"}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost-native min-h-9 px-2.5 text-xs"
                    disabled={busy !== null}
                    onClick={() => openEdit(account)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar limites
                  </button>
                  <button
                    type="button"
                    className="btn-ghost-native min-h-9 px-2.5 text-xs text-red-300"
                    disabled={busy !== null}
                    onClick={() => {
                      if (!window.confirm(`Remover a conta “${account.label}” do pool?`)) return;
                      void run(`delete-${account.id}`, () =>
                        deleteEmailSenderAction({ companyId, accountId: account.id }),
                      );
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remover
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}

      {form && canManage && companyId ? (
        <div className="rounded-2xl border border-blue-400/20 bg-blue-400/[0.04] p-4">
          <h3 className="font-bold text-zinc-50">
            {form.accountId ? `Editar conta — ${form.label || "sem nome"}` : "Nova conta de envio"}
          </h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <SelectInput
              name="pool-provider"
              label="Serviço de envio"
              value={form.providerId}
              options={EMAIL_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(e) =>
                setForm((f) =>
                  f
                    ? {
                        ...f,
                        providerId: e.target.value,
                        values: { port: "587", secure: "starttls", region: "us-east-1" },
                      }
                    : f,
                )
              }
            />
            <TextInput
              name="pool-label"
              label="Nome da conta"
              required
              value={form.label}
              placeholder="Ex.: SMTP principal, Resend backup…"
              onChange={(e) => setForm((f) => (f ? { ...f, label: e.target.value } : f))}
            />
            {formProvider?.fields.map((field) => {
              const common = {
                name: `pool-${field.key}`,
                label: field.label,
                required: field.required,
                helpText: field.help,
                value: form.values[field.key] ?? "",
                placeholder:
                  field.secret && form.accountId ? "•••••• (vazio = manter a atual)" : field.placeholder,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
                  setForm((f) =>
                    f ? { ...f, values: { ...f.values, [field.key]: e.target.value } } : f,
                  ),
              };
              if (field.type === "select") {
                const { placeholder: _placeholder, ...selectProps } = common;
                return (
                  <SelectInput key={field.key} {...selectProps} options={field.options ?? []} />
                );
              }
              if (field.type === "password") return <PasswordInput key={field.key} {...common} />;
              if (field.type === "email") return <EmailInput key={field.key} {...common} />;
              if (field.type === "number") return <NumberInput key={field.key} {...common} />;
              return <TextInput key={field.key} {...common} />;
            })}
          </div>

          <div className="mt-4 grid gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-3">
            <NumberInput
              name="pool-quota"
              label="Quantidade que a conta aceita"
              value={form.sendQuota}
              min={1}
              step={1}
              placeholder="Vazio = ilimitado"
              helpText="Teto de e-mails aceitos no período ao lado."
              onChange={(e) => setForm((f) => (f ? { ...f, sendQuota: e.target.value } : f))}
            />
            <SelectInput
              name="pool-quota-period"
              label="Período da quantidade"
              value={form.sendQuotaPeriod}
              options={[
                { value: "day", label: "Por dia" },
                { value: "month", label: "Por mês" },
                { value: "total", label: "No total da conta" },
              ]}
              onChange={(e) =>
                setForm((f) =>
                  f ? { ...f, sendQuotaPeriod: e.target.value as EmailQuotaPeriod } : f,
                )
              }
            />
            <NumberInput
              name="pool-hourly-limit"
              label="Limite de envio por hora"
              value={form.hourlyLimit}
              min={1}
              step={1}
              placeholder="Vazio = ilimitado"
              helpText="Janela móvel de 60 minutos, somando todas as campanhas."
              onChange={(e) => setForm((f) => (f ? { ...f, hourlyLimit: e.target.value } : f))}
            />
          </div>

          <div className="mt-3">
            <SwitchInput
              name="pool-enabled"
              label="Ativa no pool (envia junto com as outras contas)"
              checked={form.sendingEnabled}
              onChange={(e) =>
                setForm((f) => (f ? { ...f, sendingEnabled: e.target.checked } : f))
              }
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary-native min-h-10 px-4 text-sm"
              disabled={busy !== null}
              onClick={() => submit("test")}
            >
              {busy === "save-test" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Testar e salvar
            </button>
            <button
              type="button"
              className="btn-ghost-native min-h-10 px-3 text-sm"
              disabled={busy !== null}
              onClick={() => submit("draft")}
            >
              Salvar rascunho
            </button>
            <button
              type="button"
              className="btn-ghost-native min-h-10 px-3 text-sm"
              disabled={busy !== null}
              onClick={() => setForm(null)}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
