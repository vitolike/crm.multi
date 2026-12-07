"use client";

import { useCallback, useEffect, useState } from "react";

interface TicketRow {
  id: string; subject: string; status: string; priority: string; channel: string;
  assignee_id: string | null; sentiment: number; tags: string[]; created_at: string;
  resolution_due: string | null;
}
interface TicketDetail extends TicketRow {
  description: string; csat: number | null;
  messages: Array<{ id: string; direction: string; author: string; body: string; is_internal: boolean; created_at: string }>;
  events: Array<{ id: string; type: string; created_at: string }>;
}
interface Suggested { article: { id: string; title: string }; score: number }

async function cxFetch<T>(path: string, companyId: string, init?: RequestInit): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`/api/v1${path}${sep}company_id=${encodeURIComponent(companyId)}`, {
    ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const json = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!res.ok || !json.success) throw new Error(json.error?.message ?? `HTTP ${res.status}`);
  return json.data;
}

const STATUS_LABEL: Record<string, string> = {
  new: "Novo", open: "Aberto", pending: "Pendente", resolved: "Resolvido", closed: "Fechado",
};

export function SupportConsole({ companyId }: { companyId: string }) {
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [suggested, setSuggested] = useState<Suggested[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [reply, setReply] = useState("");
  const [subject, setSubject] = useState("");
  const [desc, setDesc] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (q) params.set("q", q);
      const data = await cxFetch<TicketRow[]>(`/cx/tickets?${params.toString()}`, companyId);
      setTickets(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar tickets.");
    } finally { setLoading(false); }
  }, [companyId, status, q]);

  useEffect(() => { void load(); }, [load]);

  async function openTicket(id: string) {
    try {
      const [d, s] = await Promise.all([
        cxFetch<TicketDetail>(`/cx/tickets/${id}`, companyId),
        cxFetch<Suggested[]>(`/cx/tickets/${id}/suggested-articles?limit=3`, companyId),
      ]);
      setDetail(d); setSuggested(s);
      await cxFetch(`/cx/tickets/${id}/viewing`, companyId, { method: "POST", body: "{}" }).catch(() => undefined);
    } catch (e) { setError(e instanceof Error ? e.message : "Falha ao abrir ticket."); }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !reply.trim()) return;
    try {
      await cxFetch(`/cx/tickets/${detail.id}/messages`, companyId, { method: "POST", body: JSON.stringify({ body: reply }) });
      setReply("");
      await openTicket(detail.id);
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao responder."); }
  }

  async function patchStatus(next: string) {
    if (!detail) return;
    await cxFetch(`/cx/tickets/${detail.id}`, companyId, { method: "PATCH", body: JSON.stringify({ status: next }) });
    await openTicket(detail.id); await load();
  }

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim()) return;
    await cxFetch("/cx/tickets", companyId, { method: "POST", body: JSON.stringify({ subject, description: desc }) });
    setSubject(""); setDesc("");
    await load();
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</div>}

      <form onSubmit={createTicket} className="card-panel grid gap-2 p-4 sm:grid-cols-[1fr_1fr_auto]">
        <input className="field-input" placeholder="Assunto do novo ticket" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Assunto" />
        <input className="field-input" placeholder="Descrição (opcional)" value={desc} onChange={(e) => setDesc(e.target.value)} aria-label="Descrição" />
        <button className="btn-primary-native" type="submit">Criar ticket</button>
      </form>

      <div className="flex flex-wrap gap-2">
        <input className="field-input flex-1" placeholder="Buscar por assunto…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar tickets" />
        <select className="field-input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Todos os status</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>

      {loading ? <p className="text-sm text-zinc-400">Carregando tickets…</p> :
        tickets.length === 0 ? <div className="card-panel p-6 text-sm text-zinc-400">Nenhum ticket para estes filtros.</div> : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              {tickets.map((t) => (
                <button key={t.id} type="button" onClick={() => void openTicket(t.id)}
                  className={`card-panel w-full p-4 text-left transition hover:border-sky-400/40 ${detail?.id === t.id ? "border-sky-400/50" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-100">{t.subject}</span>
                    <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">{STATUS_LABEL[t.status] ?? t.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">
                    {t.channel} · prioridade {t.priority} · sentimento {t.sentiment}
                    {t.resolution_due ? ` · SLA até ${new Date(t.resolution_due).toLocaleString("pt-BR")}` : ""}
                  </p>
                  {t.tags?.length > 0 && <p className="mt-1 text-[11px] text-zinc-400">{t.tags.join(", ")}</p>}
                </button>
              ))}
            </div>

            <div className="card-panel h-fit p-4">
              {!detail ? <p className="text-sm text-zinc-400">Selecione um ticket para ver mensagens, timeline e artigos sugeridos.</p> : (
                <div className="space-y-3">
                  <div>
                    <h2 className="font-bold text-zinc-100">{detail.subject}</h2>
                    <p className="text-xs text-zinc-500">{detail.channel} · {detail.priority} · CSAT: {detail.csat ?? "—"}</p>
                    {detail.description && <p className="mt-2 text-sm text-zinc-300">{detail.description}</p>}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {["open", "pending", "resolved", "closed"].map((s) => (
                      <button key={s} type="button" onClick={() => void patchStatus(s)} className="btn-secondary-native !px-2.5 !py-1 text-xs">
                        {STATUS_LABEL[s]}
                      </button>
                    ))}
                    <button type="button" onClick={() => void cxFetch(`/cx/tickets/${detail.id}/route-apply`, companyId, { method: "POST", body: "{}" }).then(() => openTicket(detail.id))}
                      className="btn-secondary-native !px-2.5 !py-1 text-xs">Aplicar roteamento</button>
                  </div>

                  {suggested.length > 0 && (
                    <div className="rounded-lg border border-zinc-800 p-3">
                      <p className="mb-1 text-xs font-semibold tracking-wide text-zinc-400">ARTIGOS SUGERIDOS (KB)</p>
                      {suggested.map((s) => <p key={s.article.id} className="text-sm text-zinc-300">• {s.article.title} <span className="text-xs text-zinc-500">({s.score.toFixed(2)})</span></p>)}
                    </div>
                  )}

                  <div className="max-h-64 space-y-2 overflow-y-auto">
                    {detail.messages.map((m) => (
                      <div key={m.id} className={`rounded-lg p-2.5 text-sm ${m.is_internal ? "bg-amber-400/10 text-amber-100" : m.direction === "in" ? "bg-white/[0.04] text-zinc-200" : "bg-sky-400/10 text-sky-100"}`}>
                        <span className="text-[11px] text-zinc-500">{m.is_internal ? "nota interna" : m.direction} · {m.author} · {new Date(m.created_at).toLocaleString("pt-BR")}</span>
                        <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
                      </div>
                    ))}
                    {detail.messages.length === 0 && <p className="text-sm text-zinc-500">Sem mensagens ainda.</p>}
                  </div>

                  <form onSubmit={sendReply} className="flex gap-2">
                    <input className="field-input flex-1" placeholder="Responder ao cliente…" value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Resposta" />
                    <button className="btn-primary-native" type="submit">Responder</button>
                  </form>
                  <p className="text-[11px] text-zinc-500">Timeline: {detail.events.map((e) => e.type).join(" → ") || "—"}</p>
                </div>
              )}
            </div>
          </div>
        )}
    </div>
  );
}
