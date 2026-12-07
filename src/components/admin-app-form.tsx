"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  History,
  Loader2,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Tag,
  X,
} from "lucide-react";
import type { ApplicationFields, AppStatus } from "@/db/schema";
import {
  APP_FIELD_LABELS,
  APP_STATUS_LABELS,
  diffSnapshots,
  isSemver,
  snapshotOf,
  validateIconValue,
  type AppFieldChange,
} from "@/lib/admin-apps-domain";
import { ApplicationIconField } from "@/components/admin-app-icon-field";
import { formatDate } from "@/lib/format";
import type { ApplicationApi, ApplicationHistory } from "@/lib/admin-apps";

type TabId = "general" | "settings" | "metadata" | "preview" | "history";

const TABS: { id: TabId; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "general", label: "Dados Gerais", icon: SlidersHorizontal },
  { id: "settings", label: "Configurações", icon: Settings2 },
  { id: "metadata", label: "Metadados", icon: Tag },
  { id: "preview", label: "Preview", icon: Eye },
  { id: "history", label: "Histórico", icon: History },
];

const ACTION_LABELS: Record<string, string> = {
  created: "Cadastro",
  updated: "Edição",
  status_changed: "Status",
  rollback: "Rollback",
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") {
    const text = JSON.stringify(value);
    return text.length > 140 ? `${text.slice(0, 140)}…` : text;
  }
  return String(value);
}

function initialFields(app: ApplicationApi): ApplicationFields {
  return snapshotOf({
    name: app.name,
    description: app.description,
    version: app.version,
    status: app.status,
    iconUrl: app.icon_url,
    settings: app.settings ?? {},
    metadata: app.metadata ?? {},
  });
}

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: { code: string; message: string; details?: unknown };
}

export function ApplicationEditForm({
  application,
  history,
  initialTab = "general",
}: {
  application: ApplicationApi;
  history: ApplicationHistory;
  initialTab?: TabId;
}) {
  const router = useRouter();
  const original = useMemo(() => initialFields(application), [application]);

  const [name, setName] = useState(original.name);
  const [description, setDescription] = useState(original.description ?? "");
  const [version, setVersion] = useState(original.version);
  const [status, setStatus] = useState<AppStatus>(original.status);
  const [iconUrl, setIconUrl] = useState(original.iconUrl ?? "");
  const [settingsText, setSettingsText] = useState(() => JSON.stringify(original.settings, null, 2));
  const [metadataText, setMetadataText] = useState(() => JSON.stringify(original.metadata, null, 2));

  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState(application.updated_at);
  const [tab, setTab] = useState<TabId>(initialTab);
  const [confirmSave, setConfirmSave] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<ApplicationHistory["versions"][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  /* ---------------------------------------------------------- validação local */
  const parsedSettings = useMemo(() => tryParseJson(settingsText), [settingsText]);
  const parsedMetadata = useMemo(() => tryParseJson(metadataText), [metadataText]);

  const candidate: ApplicationFields | null =
    parsedSettings.value && parsedMetadata.value
      ? snapshotOf({
          name,
          description: description || null,
          version,
          status,
          iconUrl: iconUrl || null,
          settings: parsedSettings.value,
          metadata: parsedMetadata.value,
        })
      : null;

  const changes: AppFieldChange[] = candidate ? diffSnapshots(original, candidate) : [];

  const fieldErrors: Record<string, string> = {};
  if (touched || name !== original.name) {
    if (name.trim().length < 3) fieldErrors.name = "O nome precisa de ao menos 3 caracteres.";
    else if (name.trim().length > 100) fieldErrors.name = "O nome pode ter no máximo 100 caracteres.";
  }
  if (description.length > 500) fieldErrors.description = "A descrição pode ter no máximo 500 caracteres.";
  if (!isSemver(version)) fieldErrors.version = "Informe uma versão semântica válida (ex.: 1.2.0).";
  const iconError = validateIconValue(iconUrl || null);
  if (iconError) fieldErrors.iconUrl = iconError;
  if (parsedSettings.error) fieldErrors.settings = parsedSettings.error;
  if (parsedMetadata.error) fieldErrors.metadata = parsedMetadata.error;

  const invalid = Object.keys(fieldErrors).length > 0;

  function resetForm() {
    setName(original.name);
    setDescription(original.description ?? "");
    setVersion(original.version);
    setStatus(original.status);
    setIconUrl(original.iconUrl ?? "");
    setSettingsText(JSON.stringify(original.settings, null, 2));
    setMetadataText(JSON.stringify(original.metadata, null, 2));
    setTouched(false);
    setConflictMsg(null);
  }

  async function callApi(
    path: string,
    method: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; payload: ApiEnvelope<ApplicationApi> | null }> {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await res.json().catch(() => null)) as ApiEnvelope<ApplicationApi> | null;
    return { status: res.status, payload };
  }

  async function save() {
    if (!candidate || invalid) return;
    setBusy(true);
    setToast(null);
    setConflictMsg(null);
    try {
      const { status: httpStatus, payload } = await callApi(
        `/api/admin/apps/${application.id}`,
        "PUT",
        {
          name: candidate.name,
          description: candidate.description,
          version: candidate.version,
          status: candidate.status,
          icon_url: candidate.iconUrl,
          settings: candidate.settings,
          metadata: candidate.metadata,
          expected_updated_at: expectedUpdatedAt,
        },
      );
      if (httpStatus === 409) {
        setConflictMsg(
          payload?.error?.message ??
            "Esta aplicação foi alterada por outro administrador. Recarregue a página.",
        );
        return;
      }
      if (!payload?.success) {
        setToast({ ok: false, text: payload?.error?.message ?? "Não foi possível salvar." });
        return;
      }
      setExpectedUpdatedAt(payload.data.updated_at);
      setToast({ ok: true, text: payload.message ?? "Aplicação atualizada." });
      setConfirmSave(false);
      router.refresh();
    } catch {
      setToast({ ok: false, text: "Falha de rede ao salvar. Tente novamente." });
    } finally {
      setBusy(false);
    }
  }

  async function rollback() {
    if (!rollbackTarget) return;
    setBusy(true);
    setToast(null);
    setConflictMsg(null);
    try {
      const { status: httpStatus, payload } = await callApi(
        `/api/admin/apps/${application.id}/rollback`,
        "POST",
        { version_id: rollbackTarget.id, expected_updated_at: expectedUpdatedAt },
      );
      if (httpStatus === 409) {
        setConflictMsg(
          payload?.error?.message ??
            "Esta aplicação foi alterada por outro administrador. Recarregue a página.",
        );
        return;
      }
      if (!payload?.success) {
        setToast({ ok: false, text: payload?.error?.message ?? "Não foi possível reverter." });
        return;
      }
      setExpectedUpdatedAt(payload.data.updated_at);
      setToast({ ok: true, text: payload.message ?? "Rollback concluído." });
      setRollbackTarget(null);
      router.refresh();
    } catch {
      setToast({ ok: false, text: "Falha de rede ao reverter. Tente novamente." });
    } finally {
      setBusy(false);
    }
  }

  const latestVersionNumber = history.versions[0]?.version_number ?? null;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------ toasts */}
      {toast && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            toast.ok
              ? "border-sky-400/30 bg-sky-400/10 text-sky-200"
              : "border-red-400/30 bg-red-400/10 text-red-200"
          }`}
        >
          {toast.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          )}
          <span className="flex-1">{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dispensar aviso" className="opacity-70 hover:opacity-100">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}

      {conflictMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">{conflictMsg}</span>
          <button type="button" className="btn-ghost-native !min-h-9 !px-3 text-xs" onClick={() => router.refresh()}>
            Recarregar
          </button>
        </div>
      )}

      {/* -------------------------------------------------------------- abas */}
      <div className="flex gap-1 overflow-x-auto rounded-2xl border border-white/[0.07] bg-white/[0.04] p-1" role="tablist" aria-label="Seções da aplicação">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition ${
              tab === id ? "bg-[#0a84ff] text-white shadow-[0_2px_12px_rgb(10_132_255/0.35)]" : "text-zinc-300 hover:bg-white/[0.06]"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
            {id === "history" && history.versions.length > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${tab === id ? "bg-white/25" : "bg-white/[0.08]"}`}>
                {history.versions.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ------------------------------------------------------- dados gerais */}
      {tab === "general" && (
        <section className="card-panel space-y-4 p-5 sm:p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="app-name">Nome *</label>
              <input
                id="app-name"
                className="field-input"
                value={name}
                maxLength={120}
                onChange={(e) => { setName(e.target.value); setTouched(true); }}
                aria-invalid={Boolean(fieldErrors.name)}
              />
              {fieldErrors.name && <p className="mt-1.5 text-xs text-red-300">{fieldErrors.name}</p>}
            </div>
            <div>
              <label className="field-label" htmlFor="app-version">Versão (semântica) *</label>
              <input
                id="app-version"
                className="field-input font-mono"
                value={version}
                maxLength={50}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0.0"
                aria-invalid={Boolean(fieldErrors.version)}
              />
              {fieldErrors.version && <p className="mt-1.5 text-xs text-red-300">{fieldErrors.version}</p>}
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="app-description">Descrição</label>
            <textarea
              id="app-description"
              className="field-input min-h-24"
              value={description}
              maxLength={600}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="O que esta aplicação faz, para quem e onde é usada…"
              aria-invalid={Boolean(fieldErrors.description)}
            />
            <div className="mt-1 flex items-center justify-between">
              {fieldErrors.description ? (
                <p className="text-xs text-red-300">{fieldErrors.description}</p>
              ) : (
                <span />
              )}
              <span className="text-xs text-zinc-500">{description.length}/500</span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="app-status">Status</label>
              <select
                id="app-status"
                className="field-input"
                value={status}
                onChange={(e) => setStatus(e.target.value as AppStatus)}
              >
                {(Object.keys(APP_STATUS_LABELS) as AppStatus[]).map((s) => (
                  <option key={s} value={s}>{APP_STATUS_LABELS[s]} ({s})</option>
                ))}
              </select>
            </div>
            <ApplicationIconField
              id="app-icon"
              value={iconUrl}
              onChange={setIconUrl}
              error={fieldErrors.iconUrl}
            />
          </div>

          {/* A prévia do ícone fica dentro de ApplicationIconField. */}
        </section>
      )}

      {/* ------------------------------------------------------- configurações */}
      {tab === "settings" && (
        <section className="card-panel space-y-3 p-5 sm:p-6">
          <div>
            <label className="field-label" htmlFor="app-settings">Configurações (JSON)</label>
            <textarea
              id="app-settings"
              className="field-input min-h-64 font-mono text-xs leading-relaxed"
              value={settingsText}
              onChange={(e) => setSettingsText(e.target.value)}
              spellCheck={false}
              aria-invalid={Boolean(fieldErrors.settings)}
            />
          </div>
          <JsonStatus error={fieldErrors.settings} count={parsedSettings.value ? Object.keys(parsedSettings.value).length : null} noun="chaves" />
        </section>
      )}

      {/* ---------------------------------------------------------- metadados */}
      {tab === "metadata" && (
        <section className="card-panel space-y-3 p-5 sm:p-6">
          <div>
            <label className="field-label" htmlFor="app-metadata">Metadados (JSON)</label>
            <textarea
              id="app-metadata"
              className="field-input min-h-64 font-mono text-xs leading-relaxed"
              value={metadataText}
              onChange={(e) => setMetadataText(e.target.value)}
              spellCheck={false}
              aria-invalid={Boolean(fieldErrors.metadata)}
            />
          </div>
          <JsonStatus error={fieldErrors.metadata} count={parsedMetadata.value ? Object.keys(parsedMetadata.value).length : null} noun="chaves" />
        </section>
      )}

      {/* ------------------------------------------------------------- preview */}
      {tab === "preview" && (
        <section className="card-panel space-y-4 p-5 sm:p-6" aria-label="Preview da aplicação">
          <p className="text-sm text-zinc-400">
            É assim que a aplicação aparece com os valores atuais do formulário — nada foi salvo ainda.
          </p>
          <article className="rounded-2xl border border-white/[0.08] bg-[#070d18] p-5">
            <header className="flex items-start gap-4">
              {iconUrl && !fieldErrors.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={iconUrl} alt="" className="h-14 w-14 shrink-0 rounded-2xl object-contain" />
              ) : (
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-blue-500/15 text-lg font-bold text-blue-200" aria-hidden>
                  {(name.trim()[0] ?? "?").toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-lg font-bold text-zinc-50">{name.trim() || "Nome da aplicação"}</h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 font-mono text-xs text-zinc-200">v{version.trim() || "…"}</span>
                  <StatusChip status={status} />
                </div>
              </div>
            </header>
            <p className="mt-4 text-sm whitespace-pre-wrap text-zinc-300">{description.trim() || "Sem descrição."}</p>
          </article>
          <div className="grid gap-4 lg:grid-cols-2">
            <PreviewJson title="Configurações" text={settingsText} error={fieldErrors.settings} />
            <PreviewJson title="Metadados" text={metadataText} error={fieldErrors.metadata} />
          </div>
          {changes.length > 0 && (
            <div className="rounded-xl border border-sky-400/25 bg-sky-400/[0.07] p-4">
              <p className="text-sm font-semibold text-sky-200">Alterações pendentes ({changes.length})</p>
              <ul className="mt-2 space-y-1 text-sm text-zinc-300">
                {changes.map((c) => (
                  <li key={c.field}>
                    <strong className="text-zinc-100">{APP_FIELD_LABELS[c.field]}:</strong>{" "}
                    <span className="text-red-300 line-through">{formatValue(c.oldValue)}</span> →{" "}
                    <span className="text-emerald-300">{formatValue(c.newValue)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* ----------------------------------------------------------- histórico */}
      {tab === "history" && (
        <section className="space-y-5" aria-label="Histórico de versões">
          <div className="card-panel overflow-hidden">
            <h3 className="border-b border-zinc-800 px-5 py-3.5 text-sm font-bold">Versões</h3>
            {history.versions.length === 0 ? (
              <p className="px-5 py-6 text-sm text-zinc-400">Nenhuma versão registrada.</p>
            ) : (
              <ul className="divide-y divide-zinc-800">
                {history.versions.map((v) => {
                  const isLatest = v.version_number === latestVersionNumber;
                  return (
                    <li key={v.id} className="space-y-3 px-5 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-xs font-bold text-blue-200">
                          #{v.version_number}
                        </span>
                        <span className="font-mono text-xs text-zinc-300">v{v.semver}</span>
                        {isLatest && (
                          <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                            atual
                          </span>
                        )}
                        {v.source_version_id && (
                          <span className="rounded-full bg-amber-400/15 px-2.5 py-0.5 text-xs font-medium text-amber-200">
                            criada por rollback
                          </span>
                        )}
                        <span className="text-xs text-zinc-500">
                          {formatDate(v.created_at)} · {v.created_by ?? "sistema"}
                        </span>
                        {!isLatest && (
                          <button
                            type="button"
                            className="btn-ghost-native ml-auto !min-h-9 !px-3 text-xs"
                            onClick={() => setRollbackTarget(v)}
                            disabled={busy}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reverter para esta
                          </button>
                        )}
                      </div>
                      <p className="text-sm text-zinc-300">{v.change_summary}</p>
                      {v.diff_from_previous.length > 0 && (
                        <ul className="space-y-1 rounded-lg bg-white/[0.03] p-3 text-xs text-zinc-400">
                          {v.diff_from_previous.map((d) => (
                            <li key={d.field} className="break-words">
                              <strong className="text-zinc-200">{d.field_label ?? d.field}:</strong>{" "}
                              <span className="text-red-300 line-through">{formatValue(d.old_value)}</span> →{" "}
                              <span className="text-emerald-300">{formatValue(d.new_value)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="card-panel overflow-hidden">
            <h3 className="border-b border-zinc-800 px-5 py-3.5 text-sm font-bold">Auditoria</h3>
            {history.audit.length === 0 ? (
              <p className="px-5 py-6 text-sm text-zinc-400">Nenhum registro de auditoria.</p>
            ) : (
              <ul className="max-h-96 divide-y divide-zinc-800 overflow-y-auto">
                {history.audit.map((a) => (
                  <li key={a.id} className="px-5 py-3 text-xs text-zinc-400">
                    <span className="font-semibold text-zinc-200">{ACTION_LABELS[a.action] ?? a.action}</span>
                    {a.field_label ? <> · {a.field_label}</> : null}
                    {" · "}
                    {formatDate(a.created_at)}
                    {(a.old_value !== null || a.new_value !== null) && (
                      <span className="mt-0.5 block break-words">
                        <span className="text-red-300 line-through">{formatValue(a.old_value)}</span> →{" "}
                        <span className="text-emerald-300">{formatValue(a.new_value)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* --------------------------------------------------------------- ações */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary-native !min-h-10 !px-4 text-sm"
          onClick={() => { setTouched(true); if (!invalid && candidate) setConfirmSave(true); }}
          disabled={busy || tab === "history"}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
          Salvar alterações
        </button>
        <button type="button" className="btn-ghost-native !min-h-10 !px-4 text-sm" onClick={() => setTab("preview")}>
          <Eye className="h-4 w-4" aria-hidden /> Preview
        </button>
        <button type="button" className="btn-ghost-native !min-h-10 !px-4 text-sm" onClick={resetForm} disabled={busy}>
          Cancelar edição
        </button>
        <span className="ml-auto text-xs text-zinc-500">
          {changes.length > 0
            ? `${changes.length} alteração(ões) não salva(s)`
            : "Nenhuma alteração pendente"}
          {" · "}última atualização {formatDate(application.updated_at)}
        </span>
      </div>
      {invalid && touched && (
        <p className="text-xs text-red-300">
          Corrija os campos destacados antes de salvar: {Object.values(fieldErrors)[0]}
        </p>
      )}

      {/* -------------------------------------------------- modal de confirmação */}
      {confirmSave && candidate && (
        <ConfirmModal
          title="Salvar alterações?"
          busy={busy}
          confirmLabel="Salvar"
          onClose={() => setConfirmSave(false)}
          onConfirm={save}
        >
          {changes.length === 0 ? (
            <p>Não há alterações em relação ao estado salvo.</p>
          ) : (
            <>
              <p>Os campos abaixo serão atualizados e uma nova versão será registrada no histórico:</p>
              <ul className="mt-3 space-y-1.5">
                {changes.map((c) => (
                  <li key={c.field} className="break-words text-zinc-200">
                    <strong>{APP_FIELD_LABELS[c.field]}:</strong>{" "}
                    <span className="text-red-300 line-through">{formatValue(c.oldValue)}</span> →{" "}
                    <span className="text-emerald-300">{formatValue(c.newValue)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </ConfirmModal>
      )}

      {rollbackTarget && (
        <ConfirmModal
          title={`Reverter para a versão #${rollbackTarget.version_number}?`}
          busy={busy}
          confirmLabel="Reverter"
          danger
          onClose={() => setRollbackTarget(null)}
          onConfirm={rollback}
        >
          <p>
            Os valores da versão #{rollbackTarget.version_number} (v{rollbackTarget.semver}, de{" "}
            {formatDate(rollbackTarget.created_at)}) voltarão a valer. Isso cria uma{" "}
            <strong>nova versão</strong> no histórico — nada é apagado.
          </p>
        </ConfirmModal>
      )}
    </div>
  );
}

export function tryParseJson(
  text: string,
): { value: Record<string, unknown> | null; error?: string } {
  const trimmed = text.trim();
  if (!trimmed) return { value: {}, error: undefined };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { value: null, error: "Informe um objeto JSON (ex.: {\"chave\": \"valor\"})." };
    }
    return { value: parsed as Record<string, unknown>, error: undefined };
  } catch (err) {
    return {
      value: null,
      error: `JSON inválido: ${err instanceof Error ? err.message : "erro de sintaxe"}.`,
    };
  }
}

function JsonStatus({ error, count, noun }: { error?: string; count: number | null; noun: string }) {
  if (error) return <p className="text-xs text-red-300">{error}</p>;
  return (
    <p className="text-xs text-emerald-300">
      JSON válido{count !== null ? ` · ${count} ${noun}` : ""}.
    </p>
  );
}

function PreviewJson({ title, text, error }: { title: string; text: string; error?: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-4">
      <h4 className="mb-2 text-xs font-bold tracking-wide text-zinc-300 uppercase">{title}</h4>
      {error ? (
        <p className="text-xs text-red-300">{error}</p>
      ) : (
        <pre className="max-h-56 overflow-auto text-xs whitespace-pre-wrap text-zinc-400">{text.trim() || "{}"}</pre>
      )}
    </div>
  );
}

export function StatusChip({ status }: { status: AppStatus }) {
  const styles: Record<AppStatus, string> = {
    active: "bg-emerald-400/15 text-emerald-300",
    inactive: "bg-zinc-700/60 text-zinc-300",
    draft: "bg-amber-400/15 text-amber-200",
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status]}`}>
      {APP_STATUS_LABELS[status]}
    </span>
  );
}

export function ConfirmModal({
  title,
  children,
  confirmLabel,
  danger = false,
  busy,
  onClose,
  onConfirm,
}: {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => !busy && onClose()}
    >
      <div className="card-panel max-h-[85vh] w-full max-w-md overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-zinc-50">{title}</h3>
          <button
            type="button"
            className="text-zinc-400 hover:text-zinc-100"
            onClick={onClose}
            aria-label="Fechar"
            disabled={busy}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="mt-3 text-sm text-zinc-300">{children}</div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-ghost-native !min-h-10 !px-4 text-sm" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className={`${danger ? "btn-danger-native" : "btn-primary-native"} !min-h-10 !px-4 text-sm`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
