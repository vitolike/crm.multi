"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Pause, Play, Send, UserRound } from "lucide-react";
import {
  chatGet,
  chatPatch,
  chatPost,
  CHANNEL_LABELS,
  type ApiContact,
  type ApiConversation,
  type ApiMessage,
} from "@/lib/chat/client";
import { TagsEditor } from "./tags-editor";
import { ChannelBadge, EmptyState, ErrorBanner, formatDateTime, Loading, PriorityBadge } from "./ui-bits";

interface ThreadData extends ApiConversation {
  messages: ApiMessage[];
}

export function Inbox({ companyId }: { companyId: string }) {
  const [conversations, setConversations] = useState<ApiConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [filters, setFilters] = useState({ status: "", channel: "", priority: "", q: "" });
  const [assignDraft, setAssignDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const msgsEndRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (filters.channel) params.set("channel", filters.channel);
    if (filters.priority) params.set("priority", filters.priority);
    if (filters.q) params.set("q", filters.q);
    params.set("page", "1");
    params.set("limit", "60");
    try {
      const data = await chatGet<ApiConversation[]>(`/api/v1/chat/inbox?${params.toString()}`, companyId);
      setConversations(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar conversas.");
    } finally {
      setLoading(false);
    }
  }, [companyId, filters]);

  const loadThread = useCallback(
    async (id: string) => {
      try {
        const data = await chatGet<ThreadData>(`/api/v1/chat/inbox/${id}`, companyId);
        setThread(data);
        setAssignDraft(data.assigned_to ?? "");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Falha ao carregar conversa.");
      }
    },
    [companyId],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const t = setInterval(() => {
      void loadList();
      if (selectedId) void loadThread(selectedId);
    }, 10000);
    return () => clearInterval(t);
  }, [loadList, loadThread, selectedId]);

  useEffect(() => {
    msgsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length]);

  async function sendReply() {
    if (!selectedId || !reply.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await chatPost<{ sent: boolean; outside_window?: boolean; error?: string | null }>(
        `/api/v1/chat/inbox/${selectedId}/reply`,
        companyId,
        { content: reply.trim() },
      );
      setReply("");
      await loadThread(selectedId);
      await loadList();
      if (res.outside_window) setError("Mensagem não enviada: fora da janela de 24h deste canal (use uma Message Tag aprovada).");
      else if (!res.sent && res.error) setError(res.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao enviar.");
    } finally {
      setSending(false);
    }
  }

  async function patchConv(patch: Record<string, unknown>) {
    if (!selectedId) return;
    try {
      const updated = await chatPatch<ApiConversation>(`/api/v1/chat/inbox/${selectedId}`, companyId, patch);
      setConversations((prev) => prev.map((c) => (c.id === selectedId ? { ...c, ...updated } : c)));
      setThread((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao atualizar conversa.");
    }
  }

  async function addNote() {
    if (!thread?.lead_id || !noteDraft.trim()) return;
    try {
      await chatPost(`/api/v1/chat/contacts/${thread.lead_id}/notes`, companyId, { content: noteDraft.trim() });
      setNoteDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar nota.");
    }
  }

  const contact: ApiContact | null = thread?.contact ?? null;

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold text-white">Inbox unificado</h1>
        <p className="text-sm text-zinc-400">Todas as conversas (widget, WhatsApp, Instagram, Messenger, Telegram, TikTok) em um só lugar.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      {/* Filtros */}
      <div className="card-panel mb-4 flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-44 flex-1">
          <label className="field-label" htmlFor="inbox-q">Buscar contato</label>
          <input id="inbox-q" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} className="field-input field-input-sm" placeholder="Nome, e-mail, telefone…" />
        </div>
        <div>
          <label className="field-label" htmlFor="inbox-status">Status</label>
          <select id="inbox-status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} className="field-input field-input-sm w-36">
            <option value="">Todos</option>
            <option value="open">Abertas</option>
            <option value="closed">Fechadas</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="inbox-channel">Canal</label>
          <select id="inbox-channel" value={filters.channel} onChange={(e) => setFilters((f) => ({ ...f, channel: e.target.value }))} className="field-input field-input-sm w-40">
            <option value="">Todos</option>
            {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="inbox-priority">Prioridade</label>
          <select id="inbox-priority" value={filters.priority} onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))} className="field-input field-input-sm w-36">
            <option value="">Todas</option>
            <option value="high">Alta</option>
            <option value="normal">Normal</option>
            <option value="low">Baixa</option>
          </select>
        </div>
      </div>

      <div className="flex gap-4">
        {/* Lista */}
        <aside className="card-panel w-[340px] shrink-0 self-start overflow-hidden p-0 max-lg:w-full">
          {loading ? (
            <div className="p-5"><Loading /></div>
          ) : conversations.length === 0 ? (
            <div className="p-5"><EmptyState title="Sem conversas" hint="Novas conversas do widget e dos canais aparecem aqui automaticamente." /></div>
          ) : (
            <ul className="max-h-[640px] divide-y divide-white/[0.05] overflow-y-auto">
              {conversations.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => { setSelectedId(c.id); void loadThread(c.id); }}
                    className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition hover:bg-white/[0.04] ${selectedId === c.id ? "bg-[#0a84ff]/10" : ""}`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-white">{c.contact?.name || c.channel_user_id}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-zinc-500">{formatDateTime(c.last_message_at)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <ChannelBadge channel={c.channel} />
                      <PriorityBadge priority={c.priority} />
                      {c.bot_paused && <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200">Bot pausado</span>}
                    </span>
                    <span className="line-clamp-1 text-[13px] text-zinc-400">{c.last_message || "—"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        {/* Thread */}
        <section className="card-panel flex min-w-0 flex-1 flex-col p-0">
          {!thread ? (
            <div className="p-6"><EmptyState title="Selecione uma conversa" hint="Escolha um contato na lista para ver a thread e responder como humano." /></div>
          ) : (
            <>
              <header className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{thread.contact?.name || thread.channel_user_id}</p>
                  <p className="text-xs text-zinc-500">{CHANNEL_LABELS[thread.channel] ?? thread.channel} · {thread.contact?.email || thread.contact?.phone || "sem contato direto"}</p>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <PriorityBadge priority={thread.priority} />
                  <select
                    value={thread.priority}
                    onChange={(e) => void patchConv({ priority: e.target.value })}
                    className="field-input field-input-sm w-32"
                    aria-label="Prioridade"
                  >
                    <option value="low">Baixa</option>
                    <option value="normal">Normal</option>
                    <option value="high">Alta</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void patchConv({ bot_paused: !thread.bot_paused, handoff: !thread.bot_paused })}
                    className="btn-ghost-native min-h-9 px-3 text-xs"
                  >
                    {thread.bot_paused ? <><Play className="h-3.5 w-3.5" aria-hidden /> Retomar bot</> : <><Pause className="h-3.5 w-3.5" aria-hidden /> Pausar bot</>}
                  </button>
                  <button
                    type="button"
                    onClick={() => void patchConv({ status: thread.status === "closed" ? "open" : "closed" })}
                    className="btn-ghost-native min-h-9 px-3 text-xs"
                  >
                    {thread.status === "closed" ? "Reabrir" : "Fechar"}
                  </button>
                </div>
              </header>

              <div className="flex max-h-[460px] flex-1 flex-col gap-2 overflow-y-auto bg-black/20 px-4 py-4">
                {thread.messages.map((m) => (
                  <div key={m.id} className={`flex ${m.role === "user" ? "justify-start" : "justify-end"}`}>
                    <div
                      className={`max-w-[75%] rounded-[14px] px-3.5 py-2.5 text-sm leading-relaxed ${
                        m.role === "user"
                          ? "rounded-bl-[4px] border border-white/[0.08] bg-white/[0.07] text-zinc-100"
                          : m.role === "agent"
                            ? "rounded-br-[4px] bg-[#0a84ff] text-white"
                            : "rounded-br-[4px] border border-white/[0.08] bg-white/[0.04] text-zinc-200"
                      }`}
                    >
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-zinc-400 uppercase">
                        {m.role === "user" ? <><UserRound className="h-3 w-3" aria-hidden /> Cliente</> : m.role === "agent" ? "Você (agente)" : <><Bot className="h-3 w-3" aria-hidden /> Bot</>}
                        <span className="font-normal normal-case">{formatDateTime(m.created_at)}</span>
                      </p>
                      <p className="whitespace-pre-wrap">{m.content}</p>
                    </div>
                  </div>
                ))}
                <div ref={msgsEndRef} />
              </div>

              <div className="border-t border-white/[0.06] p-3">
                <div className="flex gap-2">
                  <input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendReply(); } }}
                    placeholder="Responder como humano (pausa o bot)…"
                    className="field-input"
                    disabled={sending}
                  />
                  <button type="button" disabled={sending || !reply.trim()} onClick={() => void sendReply()} className="btn-primary-native min-h-11 px-4 text-xs disabled:opacity-50">
                    <Send className="h-4 w-4" aria-hidden /> {sending ? "Enviando…" : "Enviar"}
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-zinc-500">Fora da janela de 24h (Meta/WhatsApp) o envio é bloqueado, exceto com Message Tag aprovada.</p>
              </div>

              {/* Contato */}
              {contact && (
                <div className="border-t border-white/[0.06] px-4 py-4">
                  <p className="mb-3 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Contato</p>
                  <div className="mb-3 flex items-center gap-2">
                    <input
                      value={assignDraft}
                      onChange={(e) => setAssignDraft(e.target.value)}
                      placeholder="Atribuir a (nome/e-mail do atendente)"
                      className="field-input field-input-sm"
                      aria-label="Atribuir a"
                    />
                    <button type="button" className="btn-ghost-native min-h-9 px-3 text-xs" onClick={() => void patchConv({ assigned_to: assignDraft || null })}>
                      Atribuir
                    </button>
                  </div>
                  <TagsEditor
                    companyId={companyId}
                    contactId={contact.id}
                    initialTags={contact.tags ?? []}
                    onChanged={(tags) => setThread((prev) => (prev?.contact ? { ...prev, contact: { ...prev.contact, tags } } : prev))}
                  />
                  <div className="mt-3 flex gap-2">
                    <input value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="Nota interna…" className="field-input field-input-sm" aria-label="Nova nota" />
                    <button type="button" className="btn-ghost-native min-h-9 px-3 text-xs" disabled={!noteDraft.trim()} onClick={() => void addNote()}>
                      Nota
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] text-zinc-500">Score {contact.score} · etapa {contact.status} · origem {contact.source}</p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
