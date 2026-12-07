"use client";

import { useCallback, useEffect, useState } from "react";
import { Send } from "lucide-react";
import { chatGet, chatPost, CHANNEL_LABELS } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading, StatusPill } from "./ui-bits";

interface BroadcastRow {
  id: string;
  name: string;
  message: { text?: string };
  channels: string[];
  segment: Record<string, unknown>;
  status: string;
  scheduled_at: string | null;
  sent_at: string | null;
  recipient_count: number;
  delivered_count: number;
  read_count: number;
  replied_count: number;
  created_at: string;
}

const ALL_CHANNELS = ["whatsapp", "instagram", "messenger", "telegram", "tiktok"] as const;

export function BroadcastsManager({ companyId }: { companyId: string }) {
  const [broadcasts, setBroadcasts] = useState<BroadcastRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    text: "",
    channels: ["whatsapp"] as string[],
    tags: "",
    activeOnly: false,
    sendNow: true,
    scheduledAt: "",
  });
  const [creating, setCreating] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await chatGet<BroadcastRow[]>("/api/v1/chat/broadcasts", companyId);
      setBroadcasts(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar transmissões.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!form.name.trim() || !form.text.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const tags = form.tags.split(",").map((s) => s.trim()).filter(Boolean);
      await chatPost("/api/v1/chat/broadcasts", companyId, {
        name: form.name.trim(),
        message: { text: form.text.trim() },
        channels: form.channels,
        segment: { tags, tag_mode: "any", active_only: form.activeOnly },
        send_now: form.sendNow,
        scheduled_at: !form.sendNow && form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null,
      });
      setForm({ name: "", text: "", channels: ["whatsapp"], tags: "", activeOnly: false, sendNow: true, scheduledAt: "" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao criar transmissão.");
    } finally {
      setCreating(false);
    }
  }

  async function sendNow(b: BroadcastRow) {
    setSendingId(b.id);
    try {
      await chatPost(`/api/v1/chat/broadcasts/${b.id}/send`, companyId, {});
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao enviar.");
    } finally {
      setSendingId(null);
    }
  }

  function toggleChannel(c: string) {
    setForm((f) => ({ ...f, channels: f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c] }));
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold text-white">Transmissões (Broadcasts)</h1>
        <p className="text-sm text-zinc-400">Envie campanhas p/ segmentos por tag/canal. Fora da janela de 24h, canais Meta/WhatsApp são pulados.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="card-panel mb-5 p-5">
        <h2 className="mb-3 text-[15px] font-semibold text-white">Nova transmissão</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="field-label" htmlFor="bc-name">Nome</label>
            <input id="bc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="field-input field-input-sm" placeholder="Promoção de hoje" />
          </div>
          <div>
            <label className="field-label" htmlFor="bc-tags">Tags do segmento (separadas por vírgula)</label>
            <input id="bc-tags" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} className="field-input field-input-sm" placeholder="lead-quente, vip" />
          </div>
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="bc-text">Mensagem</label>
            <textarea id="bc-text" rows={3} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} className="field-input field-input-sm" placeholder="Olá! Temos uma novidade…" />
          </div>
          <div>
            <span className="field-label">Canais</span>
            <div className="flex flex-wrap gap-2">
              {ALL_CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200">
                  <input type="checkbox" checked={form.channels.includes(c)} onChange={() => toggleChannel(c)} className="h-3.5 w-3.5 accent-[#0a84ff]" />
                  {CHANNEL_LABELS[c] ?? c}
                </label>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-4 pb-1">
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={form.activeOnly} onChange={(e) => setForm({ ...form, activeOnly: e.target.checked })} className="h-4 w-4 accent-[#0a84ff]" />
              Só ativos (30d)
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={form.sendNow} onChange={(e) => setForm({ ...form, sendNow: e.target.checked })} className="h-4 w-4 accent-[#0a84ff]" />
              Enviar agora
            </label>
            {!form.sendNow && (
              <input type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} className="field-input field-input-sm w-52" aria-label="Agendar para" />
            )}
          </div>
        </div>
        <button type="button" disabled={creating || !form.name.trim() || !form.text.trim() || form.channels.length === 0} onClick={() => void create()} className="btn-primary-native mt-4 min-h-10 px-4 text-xs disabled:opacity-50">
          <Send className="h-4 w-4" aria-hidden /> {creating ? "Processando…" : form.sendNow ? "Criar e enviar" : "Agendar transmissão"}
        </button>
      </div>

      {loading ? (
        <Loading />
      ) : broadcasts.length === 0 ? (
        <EmptyState title="Nenhuma transmissão" hint="Crie uma campanha acima para alcançar seus contatos por tag e canal." />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {broadcasts.map((b) => (
            <article key={b.id} className="card-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-[15px] font-semibold text-white">{b.name}</h3>
                <StatusPill status={b.status} />
              </div>
              <p className="mt-1 line-clamp-2 text-[13px] text-zinc-400">{b.message?.text || "—"}</p>
              <p className="mt-2 text-xs text-zinc-500">
                {(b.channels ?? []).map((c) => CHANNEL_LABELS[c] ?? c).join(", ") || "—"} · destinatários {b.recipient_count} · entregues {b.delivered_count}
                {b.scheduled_at ? ` · agendada ${new Date(b.scheduled_at).toLocaleString("pt-BR")}` : ""}
              </p>
              {b.status !== "sent" && (
                <button type="button" disabled={sendingId === b.id} onClick={() => void sendNow(b)} className="btn-ghost-native mt-3 min-h-9 px-3 text-xs disabled:opacity-50">
                  <Send className="h-3.5 w-3.5" aria-hidden /> {sendingId === b.id ? "Enviando…" : "Enviar agora"}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
