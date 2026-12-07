"use client";

import { useCallback, useEffect, useState } from "react";
import { ListOrdered, Plus, Trash2 } from "lucide-react";
import { chatGet, chatPatch, chatPost, type ApiContact } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading } from "./ui-bits";

interface SequenceRow {
  id: string;
  name: string;
  description: string | null;
  steps: Array<{ delay_hours: number; message: { text: string } }>;
  is_active: boolean;
}

export function SequencesManager({ companyId }: { companyId: string }) {
  const [sequences, setSequences] = useState<SequenceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [steps, setSteps] = useState<Array<{ delay_hours: number; text: string }>>([
    { delay_hours: 0, text: "Olá! Passando para lembrar de você 👋" },
    { delay_hours: 24, text: "Ainda pensando? Posso ajudar com mais informações." },
  ]);
  const [creating, setCreating] = useState(false);
  const [contacts, setContacts] = useState<ApiContact[]>([]);
  const [enrollLeadBySeq, setEnrollLeadBySeq] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [seqs, cts] = await Promise.all([
        chatGet<SequenceRow[]>("/api/v1/chat/sequences", companyId),
        chatGet<ApiContact[]>("/api/v1/chat/contacts?limit=100", companyId),
      ]);
      setSequences(Array.isArray(seqs) ? seqs : []);
      setContacts(Array.isArray(cts) ? cts : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar sequências.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!name.trim() || !steps.length) return;
    setCreating(true);
    setError(null);
    try {
      await chatPost("/api/v1/chat/sequences", companyId, {
        name: name.trim(),
        steps: steps.map((s) => ({ delay_hours: Number(s.delay_hours) || 0, message: { text: s.text } })),
      });
      setName("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao criar sequência.");
    } finally {
      setCreating(false);
    }
  }

  async function toggle(seq: SequenceRow) {
    try {
      const updated = await chatPatch<SequenceRow>(`/api/v1/chat/sequences/${seq.id}`, companyId, { is_active: !seq.is_active });
      setSequences((prev) => prev.map((s) => (s.id === seq.id ? { ...s, is_active: updated.is_active } : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao atualizar.");
    }
  }

  async function enroll(seqId: string) {
    const leadId = enrollLeadBySeq[seqId];
    if (!leadId) return;
    try {
      await chatPost(`/api/v1/chat/sequences/${seqId}/enroll`, companyId, { lead_id: leadId });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao inscrever contato.");
    }
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <ListOrdered className="h-5 w-5 text-sky-300" aria-hidden /> Sequências
        </h1>
        <p className="text-sm text-zinc-400">Campanhas de gotejamento: mensagens automáticas ao longo do tempo para cada contato inscrito.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="card-panel mb-5 p-5">
        <h2 className="mb-3 text-[15px] font-semibold text-white">Nova sequência</h2>
        <label className="field-label" htmlFor="sq-name">Nome</label>
        <input id="sq-name" value={name} onChange={(e) => setName(e.target.value)} className="field-input field-input-sm max-w-md" placeholder="Nutrição de leads — 7 dias" />
        <div className="mt-4 space-y-2">
          {steps.map((s, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2 rounded-[12px] border border-white/[0.07] bg-white/[0.03] p-3">
              <div>
                <label className="field-label" htmlFor={`sq-delay-${i}`}>Após (horas)</label>
                <input id={`sq-delay-${i}`} type="number" min={0} value={s.delay_hours} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, delay_hours: Number(e.target.value) } : x)))} className="field-input field-input-sm w-28" />
              </div>
              <div className="min-w-56 flex-1">
                <label className="field-label" htmlFor={`sq-text-${i}`}>Mensagem {i + 1}</label>
                <input id={`sq-text-${i}`} value={s.text} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="field-input field-input-sm" />
              </div>
              <button type="button" className="text-red-300 hover:text-red-200" onClick={() => setSteps(steps.filter((_, j) => j !== i))} aria-label="Remover passo">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ))}
          <button type="button" className="btn-ghost-native min-h-9 px-3 text-xs" onClick={() => setSteps([...steps, { delay_hours: 24, text: "" }])}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Passo
          </button>
        </div>
        <button type="button" disabled={creating || !name.trim()} onClick={() => void create()} className="btn-primary-native mt-4 min-h-10 px-4 text-xs disabled:opacity-50">
          {creating ? "Criando…" : "Criar sequência"}
        </button>
        <p className="field-help mt-2">O envio depende do cron (<span className="font-mono">POST /api/v1/chat/cron</span>) a cada minuto.</p>
      </div>

      {loading ? (
        <Loading />
      ) : sequences.length === 0 ? (
        <EmptyState title="Sem sequências" hint="Crie uma sequência e inscreva contatos (ou automatize pela aplicação de uma tag)." />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {sequences.map((seq) => (
            <article key={seq.id} className="card-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-[15px] font-semibold text-white">{seq.name}</h3>
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={seq.is_active} onChange={() => void toggle(seq)} className="h-4 w-4 accent-[#0a84ff]" aria-label="Ativa" />
                  {seq.is_active ? "Ativa" : "Pausada"}
                </label>
              </div>
              <p className="mt-1 text-[13px] text-zinc-400">{seq.steps?.length ?? 0} passo(s)</p>
              <ol className="mt-2 space-y-1">
                {(seq.steps ?? []).map((s, i) => (
                  <li key={i} className="text-xs text-zinc-500">
                    <span className="font-mono">+{s.delay_hours}h</span> — <span className="text-zinc-300">{s.message?.text}</span>
                  </li>
                ))}
              </ol>
              <div className="mt-3 flex gap-2">
                <select
                  value={enrollLeadBySeq[seq.id] ?? ""}
                  onChange={(e) => setEnrollLeadBySeq({ ...enrollLeadBySeq, [seq.id]: e.target.value })}
                  className="field-input field-input-sm min-w-0 flex-1"
                  aria-label="Contato para inscrever"
                >
                  <option value="">Inscrever contato…</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.email || c.phone || c.channel_user_id || c.id.slice(0, 8)})</option>
                  ))}
                </select>
                <button type="button" disabled={!enrollLeadBySeq[seq.id]} onClick={() => void enroll(seq.id)} className="btn-primary-native min-h-9 px-3 text-xs disabled:opacity-50">
                  Inscrever
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
