"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  chatGet,
  chatPatch,
  chatPost,
  CHANNEL_LABELS,
  type ApiContact,
} from "@/lib/chat/client";
import { TagsEditor } from "./tags-editor";
import { ChannelBadge, EmptyState, ErrorBanner, formatDateTime, Loading } from "./ui-bits";

type Detail = ApiContact & {
  activities?: Array<{ id: string; type: string; title: string; description: string | null; actor: string; created_at: string }>;
};

export function ContactsManager({ companyId }: { companyId: string }) {
  const [items, setItems] = useState<ApiContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [channel, setChannel] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (tag) params.set("tag", tag);
    if (channel) params.set("channel", channel);
    if (activeOnly) params.set("active_only", "true");
    params.set("limit", "100");
    try {
      const data = await chatGet<ApiContact[]>(`/api/v1/chat/contacts?${params.toString()}`, companyId);
      setItems(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar contatos.");
    } finally {
      setLoading(false);
    }
  }, [companyId, q, tag, channel, activeOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openContact(id: string) {
    setDetailLoading(true);
    try {
      const data = await chatGet<Detail>(`/api/v1/chat/contacts/${id}`, companyId);
      setSelected(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao abrir contato.");
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold text-white">Contatos</h1>
        <p className="text-sm text-zinc-400">Assinantes de todos os canais — perfil, campos customizados, tags e atividade.</p>
      </div>
      <div className="card-panel mb-4 flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-52 flex-1">
          <label className="field-label" htmlFor="ct-q">Buscar</label>
          <input id="ct-q" value={q} onChange={(e) => setQ(e.target.value)} className="field-input field-input-sm" placeholder="Nome, e-mail, telefone…" />
        </div>
        <div>
          <label className="field-label" htmlFor="ct-tag">Tag</label>
          <input id="ct-tag" value={tag} onChange={(e) => setTag(e.target.value)} className="field-input field-input-sm w-40" placeholder="lead-quente" />
        </div>
        <div>
          <label className="field-label" htmlFor="ct-channel">Canal</label>
          <select id="ct-channel" value={channel} onChange={(e) => setChannel(e.target.value)} className="field-input field-input-sm w-40">
            <option value="">Todos</option>
            {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-xs text-zinc-300">
          <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} className="h-4 w-4 accent-[#0a84ff]" />
          Só ativos (30d)
        </label>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="card-panel overflow-hidden p-0">
        {loading ? (
          <div className="p-5"><Loading /></div>
        ) : items.length === 0 ? (
          <div className="p-5"><EmptyState title="Sem contatos" hint="Contatos aparecem aqui quando interagem pelo widget ou por um canal conectado." /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] tracking-wide text-zinc-500 uppercase">
                  <th className="px-4 py-3 font-medium">Contato</th>
                  <th className="px-4 py-3 font-medium">Canal</th>
                  <th className="px-4 py-3 font-medium">Tags</th>
                  <th className="px-4 py-3 font-medium">Etapa</th>
                  <th className="px-4 py-3 font-medium">Score</th>
                  <th className="px-4 py-3 font-medium">Última interação</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="cursor-pointer border-b border-white/[0.04] transition hover:bg-white/[0.03]" onClick={() => void openContact(c.id)}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{c.name}</p>
                      <p className="text-xs text-zinc-500">{c.email || c.phone || c.channel_user_id || "—"}</p>
                    </td>
                    <td className="px-4 py-3"><ChannelBadge channel={c.channel} /></td>
                    <td className="max-w-56 px-4 py-3">
                      <span className="flex flex-wrap gap-1">
                        {(c.tags ?? []).slice(0, 3).map((t) => (
                          <span key={t} className="rounded-full border border-[#0a84ff]/30 bg-[#0a84ff]/10 px-2 py-0.5 text-[11px] text-sky-200">{t}</span>
                        ))}
                        {(c.tags ?? []).length > 3 && <span className="text-[11px] text-zinc-500">+{(c.tags ?? []).length - 3}</span>}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-300">{c.status}</td>
                    <td className="px-4 py-3 text-zinc-300">{c.score}</td>
                    <td className="px-4 py-3 text-zinc-400">{formatDateTime(c.last_interaction_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <ContactDrawer
          companyId={companyId}
          contact={selected}
          loading={detailLoading}
          onClose={() => setSelected(null)}
          onSaved={(updated) => {
            setSelected(updated);
            setItems((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
          }}
        />
      )}
    </div>
  );
}

function ContactDrawer({
  companyId,
  contact,
  loading,
  onClose,
  onSaved,
}: {
  companyId: string;
  contact: Detail;
  loading: boolean;
  onClose: () => void;
  onSaved: (c: Detail) => void;
}) {
  const [form, setForm] = useState({
    name: contact.name,
    email: contact.email ?? "",
    phone: contact.phone ?? "",
    intent: contact.intent ?? "",
    gender: contact.gender ?? "",
    timezone: contact.timezone ?? "",
    language: contact.language ?? "",
  });
  const [customText, setCustomText] = useState(() => JSON.stringify(contact.custom_fields ?? {}, null, 2));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm({
      name: contact.name,
      email: contact.email ?? "",
      phone: contact.phone ?? "",
      intent: contact.intent ?? "",
      gender: contact.gender ?? "",
      timezone: contact.timezone ?? "",
      language: contact.language ?? "",
    });
    setCustomText(JSON.stringify(contact.custom_fields ?? {}, null, 2));
  }, [contact]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      let custom: Record<string, unknown> = {};
      if (customText.trim()) {
        try {
          custom = JSON.parse(customText) as Record<string, unknown>;
        } catch {
          throw new Error("Campos customizados: JSON inválido.");
        }
      }
      const updated = await chatPatch<Detail>(`/api/v1/chat/contacts/${contact.id}`, companyId, {
        name: form.name,
        email: form.email || null,
        phone: form.phone || null,
        intent: form.intent || null,
        gender: form.gender || null,
        timezone: form.timezone || null,
        language: form.language || null,
        custom_fields: custom,
      });
      onSaved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setBusy(false);
    }
  }

  async function addNote() {
    if (!note.trim()) return;
    try {
      await chatPost(`/api/v1/chat/contacts/${contact.id}/notes`, companyId, { content: note.trim() });
      setNote("");
      const fresh = await chatGet<Detail>(`/api/v1/chat/contacts/${contact.id}`, companyId);
      onSaved(fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar nota.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" role="dialog" aria-modal="true">
      <div className="h-full w-full max-w-md overflow-y-auto bg-[#0a0f1a] p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">{contact.name}</h2>
            <p className="text-xs text-zinc-500">{contact.channel ? CHANNEL_LABELS[contact.channel] ?? contact.channel : "—"} · desde {formatDateTime(contact.first_interaction_at)}</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full border border-white/10 text-zinc-300 hover:bg-white/10" aria-label="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>
        {error && <ErrorBanner message={error} />}
        {loading ? (
          <Loading label="Atualizando…" />
        ) : (
          <>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label">Nome</label>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div>
                  <label className="field-label">E-mail</label>
                  <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div>
                  <label className="field-label">Telefone</label>
                  <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div>
                  <label className="field-label">Interesse</label>
                  <input value={form.intent} onChange={(e) => setForm({ ...form, intent: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div>
                  <label className="field-label">Gênero</label>
                  <input value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div>
                  <label className="field-label">Idioma</label>
                  <input value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className="field-input field-input-sm" />
                </div>
                <div className="col-span-2">
                  <label className="field-label">Fuso horário</label>
                  <input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className="field-input field-input-sm" placeholder="America/Sao_Paulo" />
                </div>
              </div>
              <div>
                <label className="field-label">Campos customizados (JSON)</label>
                <textarea rows={5} value={customText} onChange={(e) => setCustomText(e.target.value)} className="field-input field-input-sm font-mono text-xs" />
              </div>
              <button type="button" disabled={busy} onClick={() => void save()} className="btn-primary-native min-h-10 px-4 text-xs disabled:opacity-50">
                {busy ? "Salvando…" : "Salvar perfil"}
              </button>
            </div>

            <div className="mt-6">
              <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Tags</p>
              <TagsEditor
                companyId={companyId}
                contactId={contact.id}
                initialTags={contact.tags ?? []}
                onChanged={(tags) => onSaved({ ...contact, tags })}
              />
            </div>

            <div className="mt-6">
              <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Nota interna</p>
              <div className="flex gap-2">
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Escrever nota…" className="field-input field-input-sm" />
                <button type="button" className="btn-ghost-native min-h-9 px-3 text-xs" disabled={!note.trim()} onClick={() => void addNote()}>
                  Adicionar
                </button>
              </div>
            </div>

            <div className="mt-6">
              <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Atividade recente</p>
              <ul className="space-y-2">
                {(contact.activities ?? []).slice(0, 12).map((a) => (
                  <li key={a.id} className="rounded-[10px] border border-white/[0.06] bg-white/[0.03] px-3 py-2">
                    <p className="text-[13px] text-zinc-200">{a.title}</p>
                    <p className="text-[11px] text-zinc-500">{formatDateTime(a.created_at)} · {a.actor}</p>
                  </li>
                ))}
                {(contact.activities ?? []).length === 0 && <li className="text-sm text-zinc-500">Sem atividades registradas.</li>}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
