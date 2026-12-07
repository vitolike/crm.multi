"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { chatDelete, chatGet, chatPatch, type ApiFlow } from "@/lib/chat/client";
import { EmptyState, ErrorBanner, Loading, StatusPill } from "./ui-bits";

export function FlowsManager({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [flows, setFlows] = useState<ApiFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await chatGet<ApiFlow[]>("/api/v1/chat/flows?active=false", companyId);
      setFlows(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar fluxos.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleActive(flow: ApiFlow) {
    setBusyId(flow.id);
    try {
      const updated = await chatPatch<ApiFlow>(`/api/v1/chat/flows/${flow.id}`, companyId, { is_active: !flow.is_active });
      setFlows((prev) => prev.map((f) => (f.id === flow.id ? { ...f, is_active: updated.is_active } : f)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao atualizar.");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(flow: ApiFlow) {
    if (!window.confirm(`Excluir o fluxo "${flow.name}"?`)) return;
    setBusyId(flow.id);
    try {
      await chatDelete(`/api/v1/chat/flows/${flow.id}`, companyId);
      setFlows((prev) => prev.filter((f) => f.id !== flow.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao excluir.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Fluxos de conversa</h1>
          <p className="text-sm text-zinc-400">Arraste, conecte e publique automações estilo ManyChat.</p>
        </div>
        <button
          type="button"
          onClick={() => router.push("/chat/flows/novo")}
          className="btn-primary-native min-h-10 px-4 text-xs"
        >
          <Plus className="h-4 w-4" aria-hidden /> Novo fluxo
        </button>
      </div>

      {error && <ErrorBanner message={error} />}
      {loading ? (
        <Loading />
      ) : flows.length === 0 ? (
        <EmptyState title="Nenhum fluxo ainda" hint="Crie seu primeiro fluxo (ou use o botão 'Criar com IA' dentro do editor) para começar a automatizar." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {flows.map((f) => (
            <article key={f.id} className="card-panel flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="truncate text-[15px] font-semibold text-white">{f.name}</h2>
                <StatusPill status={f.is_active ? "active" : "draft"} />
              </div>
              <p className="mt-1 line-clamp-2 min-h-10 text-[13px] text-zinc-400">{f.description || "Sem descrição"}</p>
              <p className="mt-2 text-xs text-zinc-500">
                {Object.keys(f.definition?.nodes ?? {}).length} nós · gatilho: {f.trigger_type}
              </p>
              <div className="mt-4 flex items-center gap-2 pt-1">
                <Link href={`/chat/flows/${f.id}`} className="btn-primary-native min-h-9 px-3 text-xs">
                  <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
                </Link>
                <button
                  type="button"
                  disabled={busyId === f.id}
                  onClick={() => void toggleActive(f)}
                  className="btn-ghost-native min-h-9 px-3 text-xs disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" aria-hidden /> {f.is_active ? "Pausar" : "Ativar"}
                </button>
                <button
                  type="button"
                  disabled={busyId === f.id}
                  onClick={() => void remove(f)}
                  className="ml-auto inline-flex items-center gap-1 rounded-full border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden /> Excluir
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
