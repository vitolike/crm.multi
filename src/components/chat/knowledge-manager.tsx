"use client";

import { useCallback, useEffect, useState } from "react";
import { BrainCircuit, Link2, Search, Trash2 } from "lucide-react";
import { chatDelete, chatGet, chatPatch, chatPost } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading } from "./ui-bits";

interface KnowledgeRow {
  id: string;
  title: string;
  source_type: string;
  url: string | null;
  content_preview: string;
  content_length: number;
  created_at: string;
}

interface Settings {
  ai_chat_enabled: boolean;
  greeting: string;
  chat_webhook_url: string;
}

export function KnowledgeManager({ companyId }: { companyId: string }) {
  const [entries, setEntries] = useState<KnowledgeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sourceType, setSourceType] = useState<"url" | "text">("url");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [content, setContent] = useState("");
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Array<{ title: string; chunk: string; score: number }> | null>(null);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async () => {
    try {
      const [rows, s] = await Promise.all([
        chatGet<KnowledgeRow[]>("/api/v1/chat/knowledge", companyId),
        chatGet<Settings>("/api/v1/chat/settings", companyId),
      ]);
      setEntries(Array.isArray(rows) ? rows : []);
      setSettings(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar conhecimento.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setCreating(true);
    setError(null);
    try {
      await chatPost("/api/v1/chat/knowledge", companyId, {
        title: title.trim() || undefined,
        source_type: sourceType,
        url: sourceType === "url" ? url.trim() : undefined,
        content: sourceType === "text" ? content : undefined,
      });
      setTitle("");
      setUrl("");
      setContent("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao adicionar.");
    } finally {
      setCreating(false);
    }
  }

  async function remove(id: string) {
    try {
      await chatDelete(`/api/v1/chat/knowledge/${id}`, companyId);
      setEntries((prev) => prev.filter((x) => x.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao excluir.");
    }
  }

  async function saveSettings(patch: Partial<Settings>) {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await chatPatch("/api/v1/chat/settings", companyId, {
        ai_chat_enabled: next.ai_chat_enabled,
        greeting: next.greeting,
        chat_webhook_url: next.chat_webhook_url,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar configurações.");
      void load();
    }
  }

  async function testSearch() {
    if (!query.trim()) return;
    setSearching(true);
    setHits(null);
    try {
      const res = await chatPost<{ hits: Array<{ title: string; chunk: string; score: number }> }>(
        "/api/v1/chat/knowledge/search",
        companyId,
        { query: query.trim() },
      );
      setHits(res.hits);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha na busca.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <BrainCircuit className="h-5 w-5 text-fuchsia-300" aria-hidden /> IA &amp; Conhecimento
        </h1>
        <p className="text-sm text-zinc-400">Ensine a IA com páginas e textos do seu negócio. Ela responde e qualifica leads automaticamente.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <section className="card-panel p-5">
            <h2 className="mb-3 text-[15px] font-semibold text-white">Adicionar conhecimento</h2>
            <div className="mb-3 flex gap-2">
              <button
                type="button"
                onClick={() => setSourceType("url")}
                className={`min-h-9 rounded-full px-4 text-xs font-medium transition ${sourceType === "url" ? "bg-[#0a84ff] text-white" : "border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"}`}
              >
                <Link2 className="mr-1 inline h-3.5 w-3.5" aria-hidden /> URL da página
              </button>
              <button
                type="button"
                onClick={() => setSourceType("text")}
                className={`min-h-9 rounded-full px-4 text-xs font-medium transition ${sourceType === "text" ? "bg-[#0a84ff] text-white" : "border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"}`}
              >
                Texto colado
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label" htmlFor="kn-title">Título (opcional)</label>
                <input id="kn-title" value={title} onChange={(e) => setTitle(e.target.value)} className="field-input field-input-sm" placeholder="Perguntas frequentes" />
              </div>
              {sourceType === "url" ? (
                <div>
                  <label className="field-label" htmlFor="kn-url">URL da página</label>
                  <input id="kn-url" value={url} onChange={(e) => setUrl(e.target.value)} className="field-input field-input-sm" placeholder="https://suaempresa.com/precos" />
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label className="field-label" htmlFor="kn-content">Conteúdo</label>
                  <textarea id="kn-content" rows={5} value={content} onChange={(e) => setContent(e.target.value)} className="field-input field-input-sm" placeholder="Cole aqui horários, preços, políticas, diferenciais…" />
                </div>
              )}
            </div>
            <p className="field-help mt-2">Somente o texto da página informada é lido (não navegamos subpáginas).</p>
            <button
              type="button"
              disabled={creating || (sourceType === "url" ? !url.trim() : !content.trim())}
              onClick={() => void create()}
              className="btn-primary-native mt-3 min-h-10 px-4 text-xs disabled:opacity-50"
            >
              {creating ? "Aprendendo…" : "Adicionar à base"}
            </button>
          </section>

          <section className="card-panel p-5">
            <h2 className="mb-3 text-[15px] font-semibold text-white">Base atual</h2>
            {loading ? (
              <Loading />
            ) : entries.length === 0 ? (
              <EmptyState title="Base vazia" hint="Adicione páginas ou textos para a IA responder com as informações do seu negócio." />
            ) : (
              <ul className="space-y-2">
                {entries.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 rounded-[12px] border border-white/[0.06] bg-white/[0.03] px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{e.title}</p>
                      <p className="truncate text-xs text-zinc-500">
                        {e.source_type === "url" ? e.url : "texto colado"} · {(e.content_length ?? 0).toLocaleString("pt-BR")} caracteres
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-zinc-500">{e.content_preview}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void remove(e.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-400/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remover
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="space-y-4">
          <section className="card-panel p-5">
            <h2 className="text-[15px] font-semibold text-white">Agente de IA (chat)</h2>
            <p className="mt-1 text-[13px] text-zinc-400">
              Quando ativado e nenhum fluxo está rodando, a IA conduz a conversa, tira dúvidas com a base e coleta nome/e-mail/telefone.
            </p>
            {settings ? (
              <div className="mt-4 space-y-3">
                <label className="flex items-center justify-between gap-3 rounded-[12px] border border-white/[0.07] bg-white/[0.03] px-3.5 py-3">
                  <span className="text-sm text-zinc-200">IA ativa nas conversas</span>
                  <input
                    type="checkbox"
                    checked={settings.ai_chat_enabled}
                    onChange={(e) => void saveSettings({ ai_chat_enabled: e.target.checked })}
                    className="h-5 w-5 accent-[#0a84ff]"
                    aria-label="Ativar IA"
                  />
                </label>
                <div>
                  <label className="field-label" htmlFor="kn-greeting">Mensagem de boas-vindas (sem fluxo/IA)</label>
                  <textarea
                    id="kn-greeting"
                    rows={2}
                    value={settings.greeting}
                    onChange={(e) => setSettings({ ...settings, greeting: e.target.value })}
                    onBlur={() => void saveSettings({ greeting: settings.greeting })}
                    className="field-input field-input-sm"
                    placeholder="Olá! Como posso ajudar?"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="kn-webhook">Webhook de saída ao capturar lead</label>
                  <input
                    id="kn-webhook"
                    value={settings.chat_webhook_url}
                    onChange={(e) => setSettings({ ...settings, chat_webhook_url: e.target.value })}
                    onBlur={() => void saveSettings({ chat_webhook_url: settings.chat_webhook_url })}
                    className="field-input field-input-sm"
                    placeholder="https://…/webhook (CRM, Sheets, Zapier…)"
                  />
                </div>
              </div>
            ) : (
              <Loading label="Carregando configurações…" />
            )}
          </section>

          <section className="card-panel p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-white">
              <Search className="h-4 w-4" aria-hidden /> Testar recuperação
            </h2>
            <p className="mt-1 text-[13px] text-zinc-400">Pergunte algo para ver quais trechos a IA usaria como contexto.</p>
            <div className="mt-3 flex gap-2">
              <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void testSearch(); }} placeholder="Qual o horário de funcionamento?" className="field-input field-input-sm" />
              <button type="button" disabled={searching || !query.trim()} onClick={() => void testSearch()} className="btn-ghost-native min-h-9 px-3 text-xs disabled:opacity-50">
                {searching ? "Buscando…" : "Testar"}
              </button>
            </div>
            {hits && (
              <div className="mt-3 space-y-2">
                {hits.length === 0 && <p className="text-sm text-zinc-500">Nenhum trecho relevante encontrado.</p>}
                {hits.map((h, i) => (
                  <div key={i} className="rounded-[10px] border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                    <p className="text-xs font-semibold text-sky-300">{h.title} <span className="font-normal text-zinc-500">· relevância {h.score}</span></p>
                    <p className="mt-1 line-clamp-3 text-[13px] text-zinc-300">{h.chunk}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
