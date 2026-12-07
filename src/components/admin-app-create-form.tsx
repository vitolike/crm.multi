"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2, Plus } from "lucide-react";
import type { AppStatus } from "@/db/schema";
import {
  APP_STATUS_LABELS,
  isSemver,
  validateIconValue,
} from "@/lib/admin-apps-domain";
import { ApplicationIconField } from "@/components/admin-app-icon-field";
import { ConfirmModal, StatusChip, tryParseJson } from "@/components/admin-app-form";

/**
 * Cadastro de nova aplicação (POST /api/admin/apps): mesmos campos e regras
 * da edição, com preview ao vivo e confirmação antes de criar. Ao salvar,
 * navega para a tela de edição da aplicação recém-criada.
 */
export function ApplicationCreateForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [status, setStatus] = useState<AppStatus>("draft");
  const [iconUrl, setIconUrl] = useState("");
  const [settingsText, setSettingsText] = useState("{}");
  const [metadataText, setMetadataText] = useState("{}");

  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const parsedSettings = useMemo(() => tryParseJson(settingsText), [settingsText]);
  const parsedMetadata = useMemo(() => tryParseJson(metadataText), [metadataText]);

  const fieldErrors: Record<string, string> = { ...serverErrors };
  if (name.trim().length < 3) fieldErrors.name ??= "O nome precisa de ao menos 3 caracteres.";
  else if (name.trim().length > 100) fieldErrors.name ??= "O nome pode ter no máximo 100 caracteres.";
  if (description.length > 500) fieldErrors.description ??= "A descrição pode ter no máximo 500 caracteres.";
  if (!isSemver(version)) fieldErrors.version ??= "Informe uma versão semântica válida (ex.: 1.2.0).";
  const iconError = validateIconValue(iconUrl || null);
  if (iconError) fieldErrors.iconUrl ??= iconError;
  if (parsedSettings.error) fieldErrors.settings ??= parsedSettings.error;
  if (parsedMetadata.error) fieldErrors.metadata ??= parsedMetadata.error;

  const invalid = Object.keys(fieldErrors).length > 0;
  const show = (field: string) => (attempted ? fieldErrors[field] : undefined);

  function touch() {
    setAttempted(true);
    setServerErrors({});
  }

  async function create() {
    if (!parsedSettings.value || !parsedMetadata.value || invalid) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/apps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description || null,
          version: version.trim(),
          status,
          icon_url: iconUrl.trim() || null,
          settings: parsedSettings.value,
          metadata: parsedMetadata.value,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!payload?.success) {
        const details = payload?.error?.details as
          | { field?: string; fieldErrors?: Record<string, string[]> }
          | undefined;
        if (res.status === 409 && details?.field === "name") {
          setServerErrors({ name: payload.error.message });
        } else if (details?.fieldErrors) {
          const mapped: Record<string, string> = {};
          for (const [key, messages] of Object.entries(details.fieldErrors)) {
            const clientKey = key === "icon_url" ? "iconUrl" : key;
            if (messages?.[0]) mapped[clientKey] = messages[0];
          }
          setServerErrors(mapped);
        }
        setToast(payload?.error?.message ?? "Não foi possível criar a aplicação.");
        setConfirming(false);
        return;
      }
      router.push(`/admin/apps/${payload.data.id}`);
      router.refresh();
    } catch {
      setToast("Falha de rede ao criar. Tente novamente.");
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">{toast}</span>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="card-panel space-y-4 p-5 sm:p-6" aria-label="Dados da nova aplicação">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="new-app-name">Nome *</label>
              <input
                id="new-app-name"
                className="field-input"
                value={name}
                maxLength={120}
                onChange={(e) => { setName(e.target.value); touch(); }}
                placeholder="Ex.: Portal do Parceiro"
                aria-invalid={Boolean(show("name"))}
              />
              {show("name") && <p className="mt-1.5 text-xs text-red-300">{show("name")}</p>}
            </div>
            <div>
              <label className="field-label" htmlFor="new-app-version">Versão (semântica) *</label>
              <input
                id="new-app-version"
                className="field-input font-mono"
                value={version}
                maxLength={50}
                onChange={(e) => { setVersion(e.target.value); touch(); }}
                placeholder="1.0.0"
                aria-invalid={Boolean(show("version"))}
              />
              {show("version") && <p className="mt-1.5 text-xs text-red-300">{show("version")}</p>}
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="new-app-description">Descrição</label>
            <textarea
              id="new-app-description"
              className="field-input min-h-24"
              value={description}
              maxLength={600}
              onChange={(e) => { setDescription(e.target.value); touch(); }}
              placeholder="O que esta aplicação faz, para quem e onde é usada…"
              aria-invalid={Boolean(show("description"))}
            />
            <div className="mt-1 flex items-center justify-between">
              {show("description") ? <p className="text-xs text-red-300">{show("description")}</p> : <span />}
              <span className="text-xs text-zinc-500">{description.length}/500</span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="new-app-status">Status inicial</label>
              <select
                id="new-app-status"
                className="field-input"
                value={status}
                onChange={(e) => { setStatus(e.target.value as AppStatus); touch(); }}
              >
                {(Object.keys(APP_STATUS_LABELS) as AppStatus[]).map((s) => (
                  <option key={s} value={s}>{APP_STATUS_LABELS[s]} ({s})</option>
                ))}
              </select>
            </div>
            <ApplicationIconField
              id="new-app-icon"
              value={iconUrl}
              onChange={(v) => { setIconUrl(v); touch(); }}
              error={show("iconUrl")}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="new-app-settings">Configurações (JSON)</label>
            <textarea
              id="new-app-settings"
              className="field-input min-h-32 font-mono text-xs leading-relaxed"
              value={settingsText}
              onChange={(e) => { setSettingsText(e.target.value); touch(); }}
              spellCheck={false}
              aria-invalid={Boolean(show("settings"))}
            />
            <JsonHint error={show("settings")} parsed={parsedSettings} />
          </div>

          <div>
            <label className="field-label" htmlFor="new-app-metadata">Metadados (JSON)</label>
            <textarea
              id="new-app-metadata"
              className="field-input min-h-32 font-mono text-xs leading-relaxed"
              value={metadataText}
              onChange={(e) => { setMetadataText(e.target.value); touch(); }}
              spellCheck={false}
              aria-invalid={Boolean(show("metadata"))}
            />
            <JsonHint error={show("metadata")} parsed={parsedMetadata} />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              className="btn-primary-native !min-h-10 !px-4 text-sm"
              onClick={() => { setAttempted(true); if (!invalid) setConfirming(true); }}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
              Criar aplicação
            </button>
            <Link href="/admin/apps" className="btn-ghost-native !min-h-10 !px-4 text-sm">
              Cancelar
            </Link>
          </div>
          {attempted && invalid && (
            <p className="text-xs text-red-300">
              Corrija os campos destacados: {Object.values(fieldErrors)[0]}
            </p>
          )}
        </section>

        <section className="card-panel space-y-4 p-5 sm:p-6 lg:sticky lg:top-4" aria-label="Preview da nova aplicação">
          <p className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
            <CheckCircle2 className="h-4 w-4 text-zinc-500" aria-hidden /> Preview ao vivo
          </p>
          <article className="rounded-2xl border border-white/[0.08] bg-[#070d18] p-5">
            <header className="flex items-start gap-4">
              {iconUrl && !validateIconValue(iconUrl) ? (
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
          <p className="text-xs text-zinc-500">
            Ao criar, a aplicação nasce com a **versão 1** no histórico e o registro de auditoria
            do cadastro — depois disso, qualquer mudança vira uma nova versão.
          </p>
        </section>
      </div>

      {confirming && (
        <ConfirmModal
          title="Criar esta aplicação?"
          busy={busy}
          confirmLabel="Criar aplicação"
          onClose={() => setConfirming(false)}
          onConfirm={create}
        >
          <ul className="space-y-1.5">
            <li><strong className="text-zinc-100">Nome:</strong> {name.trim()}</li>
            <li><strong className="text-zinc-100">Versão:</strong> <span className="font-mono">v{version.trim()}</span></li>
            <li><strong className="text-zinc-100">Status:</strong> {APP_STATUS_LABELS[status]}</li>
            <li><strong className="text-zinc-100">Descrição:</strong> {description.trim() || "—"}</li>
            <li><strong className="text-zinc-100">Ícone:</strong> {iconUrl.trim() ? "definido" : "nenhum"}</li>
            <li>
              <strong className="text-zinc-100">Configurações/Metadados:</strong>{" "}
              {parsedSettings.value ? Object.keys(parsedSettings.value).length : 0}/
              {parsedMetadata.value ? Object.keys(parsedMetadata.value).length : 0} chaves
            </li>
          </ul>
        </ConfirmModal>
      )}
    </div>
  );
}

function JsonHint({
  error,
  parsed,
}: {
  error?: string;
  parsed: { value: Record<string, unknown> | null; error?: string };
}) {
  if (error) return <p className="mt-1.5 text-xs text-red-300">{error}</p>;
  if (parsed.error) return <p className="mt-1.5 text-xs text-red-300">{parsed.error}</p>;
  const count = parsed.value ? Object.keys(parsed.value).length : 0;
  return <p className="mt-1.5 text-xs text-emerald-300">JSON válido · {count} chave(s).</p>;
}
