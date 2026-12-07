"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2, Zap } from "lucide-react";
import { chatDelete, chatGet, chatPatch, chatPost, CHANNEL_LABELS, type ApiFlow } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading } from "./ui-bits";

interface Trigger {
  id: string;
  type: string;
  name: string;
  channel: string;
  enabled: boolean;
  flow_id: string | null;
  config: Record<string, unknown>;
}

const TYPE_META: Record<string, { label: string; hint: string }> = {
  comment_dm: { label: "Comentário → DM", hint: "Quando alguém comentar num post (com a palavra opcional), abre a conversa no privado." },
  story_reply: { label: "Resposta a story", hint: "Abre conversa quando alguém responde a um story." },
  keyword: { label: "Palavra-chave", hint: "Qualquer mensagem contendo a palavra inicia o fluxo." },
  ref_url: { label: "Link com ref (deep link)", hint: "Links m.me / wa.me com ?ref= disparam o fluxo." },
  widget: { label: "Widget do site", hint: "Primeira interação pelo widget do site." },
};

export function GrowthManager({ companyId }: { companyId: string }) {
  const [triggers, setTriggers] = useState<Trigger[]>([]);
  const [flows, setFlows] = useState<ApiFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ type: "keyword", name: "", keyword: "", ref: "", channel: "web", flow_id: "" });
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [t, f] = await Promise.all([
        chatGet<Trigger[]>("/api/v1/chat/triggers", companyId),
        chatGet<ApiFlow[]>("/api/v1/chat/flows?active=true", companyId),
      ]);
      setTriggers(Array.isArray(t) ? t : []);
      setFlows(Array.isArray(f) ? f : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar gatilhos.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!form.flow_id) {
      setError("Selecione um fluxo para o gatilho.");
      return;
    }
    setCreating(true);
    setError(null);
    const config: Record<string, unknown> = {};
    if (form.type === "keyword") config.keywords = form.keyword.split(",").map((s) => s.trim()).filter(Boolean);
    if (form.type === "comment_dm" && form.keyword.trim()) config.keyword = form.keyword.trim();
    if (form.type === "ref_url") config.ref = form.ref.trim();
    try {
      await chatPost("/api/v1/chat/triggers", companyId, {
        type: form.type,
        name: form.name.trim() || TYPE_META[form.type].label,
        channel: form.channel,
        flow_id: form.flow_id,
        config,
        enabled: true,
      });
      setForm({ type: "keyword", name: "", keyword: "", ref: "", channel: "web", flow_id: "" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao criar gatilho.");
    } finally {
      setCreating(false);
    }
  }

  async function toggle(t: Trigger) {
    try {
      const updated = await chatPatch<Trigger>(`/api/v1/chat/triggers/${t.id}`, companyId, { enabled: !t.enabled });
      setTriggers((prev) => prev.map((x) => (x.id === t.id ? { ...x, enabled: updated.enabled } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao atualizar.");
    }
  }

  async function remove(t: Trigger) {
    if (!window.confirm(`Excluir o gatilho "${t.name}"?`)) return;
    try {
      await chatDelete(`/api/v1/chat/triggers/${t.id}`, companyId);
      setTriggers((prev) => prev.filter((x) => x.id !== t.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao excluir.");
    }
  }

  const flowName = (id: string | null) => flows.find((f) => f.id === id)?.name ?? (id ? "(fluxo)" : "—");

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold text-white">Gatilhos de crescimento</h1>
        <p className="text-sm text-zinc-400">Transforme comentários, stories, palavras-chave e links em conversas que capturam leads.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="card-panel mb-5 p-5">
        <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-white">
          <Zap className="h-4 w-4 text-amber-300" aria-hidden /> Novo gatilho
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="field-label" htmlFor="gt-type">Tipo</label>
            <select id="gt-type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="field-input field-input-sm">
              {Object.entries(TYPE_META).map(([v, m]) => (
                <option key={v} value={v}>{m.label}</option>
              ))}
            </select>
            <p className="field-help">{TYPE_META[form.type].hint}</p>
          </div>
          <div>
            <label className="field-label" htmlFor="gt-flow">Fluxo disparado</label>
            <select id="gt-flow" value={form.flow_id} onChange={(e) => setForm({ ...form, flow_id: e.target.value })} className="field-input field-input-sm">
              <option value="">Selecione um fluxo…</option>
              {flows.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="gt-name">Nome (opcional)</label>
            <input id="gt-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="field-input field-input-sm" placeholder="Ex.: Comentários do post de lançamento" />
          </div>
          <div>
            <label className="field-label" htmlFor="gt-channel">Canal</label>
            <select id="gt-channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} className="field-input field-input-sm">
              {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>
          {(form.type === "keyword" || form.type === "comment_dm") && (
            <div>
              <label className="field-label" htmlFor="gt-keyword">{form.type === "keyword" ? "Palavras-chave (separadas por vírgula)" : "Palavra no comentário (opcional)"}</label>
              <input id="gt-keyword" value={form.keyword} onChange={(e) => setForm({ ...form, keyword: e.target.value })} className="field-input field-input-sm" placeholder="preço, quero, info" />
            </div>
          )}
          {form.type === "ref_url" && (
            <div>
              <label className="field-label" htmlFor="gt-ref">Ref do link</label>
              <input id="gt-ref" value={form.ref} onChange={(e) => setForm({ ...form, ref: e.target.value })} className="field-input field-input-sm" placeholder="promo-outubro" />
              <p className="field-help font-mono text-[11px]">…/?ref=promo-outubro</p>
            </div>
          )}
        </div>
        <button type="button" disabled={creating || !form.flow_id} onClick={() => void create()} className="btn-primary-native mt-4 min-h-10 px-4 text-xs disabled:opacity-50">
          {creating ? "Criando…" : "Criar gatilho"}
        </button>
        {flows.length === 0 && <p className="field-help mt-2">Crie um fluxo ativo primeiro (página Fluxos) para poder ligá-lo a um gatilho.</p>}
      </div>

      {loading ? (
        <Loading />
      ) : triggers.length === 0 ? (
        <EmptyState title="Sem gatilhos" hint="Comentário→DM, stories, palavras-chave e links ref são as ferramentas de crescimento mais fortes do ManyChat." />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {triggers.map((t) => (
            <article key={t.id} className="card-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-[15px] font-semibold text-white">{t.name || TYPE_META[t.type]?.label || t.type}</h3>
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={t.enabled} onChange={() => void toggle(t)} className="h-4 w-4 accent-[#0a84ff]" aria-label="Ativo" />
                  {t.enabled ? "Ativo" : "Pausado"}
                </label>
              </div>
              <p className="mt-1 text-[13px] text-zinc-400">{TYPE_META[t.type]?.label ?? t.type} · {CHANNEL_LABELS[t.channel] ?? t.channel}</p>
              <p className="mt-1 text-xs text-zinc-500">Fluxo: {flowName(t.flow_id)}</p>
              <button type="button" onClick={() => void remove(t)} className="mt-3 inline-flex items-center gap-1 rounded-full border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-500/20">
                <Trash2 className="h-3.5 w-3.5" aria-hidden /> Excluir
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
