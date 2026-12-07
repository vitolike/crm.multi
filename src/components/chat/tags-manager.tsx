"use client";

import { useCallback, useEffect, useState } from "react";
import { Tags, Trash2 } from "lucide-react";
import { chatDelete, chatGet, chatPatch, chatPost } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading } from "./ui-bits";

interface TagRow {
  id: string | null;
  name: string;
  color: string | null;
  lead_count: number;
  defined: boolean;
}

interface AutomationRow {
  id: string;
  tag_name: string;
  action_type: string;
  action_payload: Record<string, unknown>;
  enabled: boolean;
}

export function TagsManager({ companyId }: { companyId: string }) {
  const [tags, setTags] = useState<TagRow[]>([]);
  const [automations, setAutomations] = useState<AutomationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newTag, setNewTag] = useState("");
  const [newColor, setNewColor] = useState("#2563eb");
  const [autoForm, setAutoForm] = useState({ tag_name: "", action_type: "webhook", url: "", note: "" });
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [t, a] = await Promise.all([
        chatGet<TagRow[]>("/api/v1/chat/tags", companyId),
        chatGet<AutomationRow[]>("/api/v1/chat/tags/automations", companyId),
      ]);
      setTags(Array.isArray(t) ? t : []);
      setAutomations(Array.isArray(a) ? a : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar tags.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createTag() {
    if (!newTag.trim()) return;
    try {
      await chatPost("/api/v1/chat/tags", companyId, { name: newTag.trim(), color: newColor });
      setNewTag("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao criar tag.");
    }
  }

  async function deleteTag(t: TagRow) {
    if (!t.id) return;
    if (!window.confirm(`Remover a definição da tag "${t.name}"? (não apaga dos contatos)`)) return;
    try {
      await chatDelete(`/api/v1/chat/tags/${t.id}`, companyId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao excluir tag.");
    }
  }

  async function createAutomation() {
    if (!autoForm.tag_name.trim()) return;
    setCreating(true);
    setError(null);
    const payload: Record<string, unknown> =
      autoForm.action_type === "webhook" ? { url: autoForm.url.trim() } : autoForm.action_type === "notify" ? { note: autoForm.note.trim() } : {};
    try {
      await chatPost("/api/v1/chat/tags/automations", companyId, {
        tag_name: autoForm.tag_name.trim(),
        action_type: autoForm.action_type,
        action_payload: payload,
        enabled: true,
      });
      setAutoForm({ tag_name: "", action_type: "webhook", url: "", note: "" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao criar automação.");
    } finally {
      setCreating(false);
    }
  }

  async function toggleAutomation(a: AutomationRow) {
    try {
      const updated = await chatPatch<AutomationRow>(`/api/v1/chat/tags/automations/${a.id}`, companyId, { enabled: !a.enabled });
      setAutomations((prev) => prev.map((x) => (x.id === a.id ? { ...x, enabled: updated.enabled } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao atualizar.");
    }
  }

  async function removeAutomation(a: AutomationRow) {
    try {
      await chatDelete(`/api/v1/chat/tags/automations/${a.id}`, companyId);
      setAutomations((prev) => prev.filter((x) => x.id !== a.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao excluir.");
    }
  }

  if (loading) return <Loading label="Carregando tags…" />;

  return (
    <div>
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <Tags className="h-5 w-5 text-sky-300" aria-hidden /> Tags &amp; Automações
        </h1>
        <p className="text-sm text-zinc-400">Organize contatos por tags e dispare ações automaticamente quando uma tag é aplicada.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card-panel p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-white">Tags</h2>
          <div className="mb-4 flex gap-2">
            <input value={newTag} onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void createTag(); }} placeholder="lead-quente" className="field-input field-input-sm flex-1" aria-label="Nova tag" />
            <input type="color" value={newColor} onChange={(e) => setNewColor(e.target.value)} className="h-9 w-10 cursor-pointer rounded-[8px] border border-white/10 bg-transparent" aria-label="Cor da tag" />
            <button type="button" disabled={!newTag.trim()} onClick={() => void createTag()} className="btn-primary-native min-h-9 px-3 text-xs disabled:opacity-50">
              Criar
            </button>
          </div>
          {tags.length === 0 ? (
            <EmptyState title="Sem tags" hint="Crie tags e aplique-as nos contatos (Inbox/Contatos) ou automaticamente por fluxos." />
          ) : (
            <ul className="space-y-2">
              {tags.map((t) => (
                <li key={t.id ?? t.name} className="flex items-center gap-3 rounded-[12px] border border-white/[0.06] bg-white/[0.03] px-3.5 py-2.5">
                  <span className="h-3 w-3 rounded-full" style={{ background: t.color ?? "#2563eb" }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-white">{t.name}</span>
                    <span className="text-xs text-zinc-500">{t.lead_count} contato(s){t.defined ? "" : " · (em uso, sem definição)"}</span>
                  </span>
                  {t.id && (
                    <button type="button" onClick={() => void deleteTag(t)} className="text-red-300 transition hover:text-red-200" aria-label={`Excluir tag ${t.name}`}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card-panel p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-white">Automação ao aplicar tag</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="auto-tag">Tag</label>
              <input id="auto-tag" value={autoForm.tag_name} onChange={(e) => setAutoForm({ ...autoForm, tag_name: e.target.value })} className="field-input field-input-sm" placeholder="lead-quente" />
            </div>
            <div>
              <label className="field-label" htmlFor="auto-action">Ação</label>
              <select id="auto-action" value={autoForm.action_type} onChange={(e) => setAutoForm({ ...autoForm, action_type: e.target.value })} className="field-input field-input-sm">
                <option value="webhook">Enviar webhook</option>
                <option value="notify">Registrar atividade/notificar</option>
                <option value="sequence">Inscrever numa sequência</option>
              </select>
            </div>
            {autoForm.action_type === "webhook" && (
              <div className="sm:col-span-2">
                <label className="field-label" htmlFor="auto-url">URL do webhook</label>
                <input id="auto-url" value={autoForm.url} onChange={(e) => setAutoForm({ ...autoForm, url: e.target.value })} className="field-input field-input-sm" placeholder="https://sua-api/hook" />
              </div>
            )}
            {autoForm.action_type === "notify" && (
              <div className="sm:col-span-2">
                <label className="field-label" htmlFor="auto-note">Nota</label>
                <input id="auto-note" value={autoForm.note} onChange={(e) => setAutoForm({ ...autoForm, note: e.target.value })} className="field-input field-input-sm" placeholder="Lead quente detectado" />
              </div>
            )}
            {autoForm.action_type === "sequence" && (
              <p className="field-help sm:col-span-2">Inscrição por tag: crie a automação via API com action_payload.sequence_id (selecione a sequência na lista de Sequências).</p>
            )}
          </div>
          <button type="button" disabled={creating || !autoForm.tag_name.trim()} onClick={() => void createAutomation()} className="btn-primary-native mt-3 min-h-10 px-4 text-xs disabled:opacity-50">
            {creating ? "Criando…" : "Criar automação"}
          </button>

          <ul className="mt-4 space-y-2">
            {automations.map((a) => (
              <li key={a.id} className="flex items-center gap-3 rounded-[12px] border border-white/[0.06] bg-white/[0.03] px-3.5 py-2.5">
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={a.enabled} onChange={() => void toggleAutomation(a)} className="h-4 w-4 accent-[#0a84ff]" aria-label="Ativa" />
                </label>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-100">
                    Tag <span className="font-semibold text-sky-300">{a.tag_name}</span> → {a.action_type}
                  </span>
                  <span className="block truncate text-xs text-zinc-500">{String((a.action_payload as { url?: string; note?: string })?.url ?? (a.action_payload as { note?: string })?.note ?? "")}</span>
                </span>
                <button type="button" onClick={() => void removeAutomation(a)} className="text-red-300 transition hover:text-red-200" aria-label="Excluir automação">
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
            {automations.length === 0 && <li className="text-sm text-zinc-500">Nenhuma automação criada.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
