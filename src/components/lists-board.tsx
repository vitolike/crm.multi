"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, Loader2, Save, Trash2, Trophy, Users } from "lucide-react";
import { SelectInput, TextInput } from "@/components/form-fields";
import { serializeDelimited } from "@/lib/leads-io";

interface MetricDef {
  key: string;
  label: string;
  unit: "numeric" | "brl" | "datetime" | "score";
  recency: boolean;
  description: string;
}

interface TopRow {
  id: string;
  name: string;
  email: string | null;
  status: string;
  faixa: string | null;
  classificacao: string | null;
  qtd_depositos: number | null;
  qtd_jogadas: number | null;
  total_depositado_brl: number | null;
  total_apostado_brl: number | null;
  ultima_jogada_em: string | null;
  ultimo_deposito_em: string | null;
  metric_value: number | string | null;
}

interface SavedList {
  id: string;
  name: string;
  description: string;
  metric: string;
  window_days: number | null;
  filters: Record<string, unknown>;
}

const PAGE_SIZE = 50;

const fmtNum = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const fmtBrl = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2 });
const fmtDate = (v: string | null) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
};

function fmtMetric(unit: MetricDef["unit"], v: number | string | null): string {
  if (v == null) return "—";
  if (unit === "brl") return fmtBrl(Number(v));
  if (unit === "datetime") return fmtDate(String(v));
  if (unit === "score") return Number(v).toFixed(2);
  return fmtNum(Number(v));
}

function metricColor(rank: number): string {
  if (rank === 1) return "border-amber-400/40 bg-amber-500/10 text-amber-200";
  if (rank === 2) return "border-zinc-300/30 bg-zinc-400/10 text-zinc-200";
  if (rank === 3) return "border-orange-600/40 bg-orange-700/10 text-orange-300";
  return "border-white/[0.08] bg-white/[0.04] text-zinc-400";
}

export function ListsBoard({
  initialCompanyId,
  companies,
}: {
  initialCompanyId: string | null;
  companies: { id: string; name: string }[];
}) {
  const [companyId, setCompanyId] = useState(initialCompanyId ?? "");
  const [metrics, setMetrics] = useState<MetricDef[]>([]);
  const [metric, setMetric] = useState("score_geral");
  const [windowDays, setWindowDays] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [rows, setRows] = useState<TopRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedLists, setSavedLists] = useState<SavedList[]>([]);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const reqId = useRef(0);

  const metricDef = useMemo(() => metrics.find((m) => m.key === metric), [metrics, metric]);

  // catálogo de métricas (uma vez)
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/v1/lists/metrics", { credentials: "same-origin" });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.data?.metrics) setMetrics(json.data.metrics as MetricDef[]);
      } catch {
        /* catálogo opcional: fallback abaixo cobre */
      }
    })();
  }, []);

  const load = useCallback(
    async (opts: { reset?: boolean } = {}) => {
      if (!companyId) return;
      const id = ++reqId.current;
      setLoading(true);
      setError(null);
      try {
        const nextOffset = opts.reset ? 0 : offset;
        const params = new URLSearchParams({
          company_id: companyId,
          metric,
          limit: String(PAGE_SIZE),
          offset: String(nextOffset),
        });
        if (metricDef?.recency && windowDays) params.set("window_days", windowDays);
        if (status) params.set("status", status);
        if (appliedQ) params.set("q", appliedQ);
        const res = await fetch(`/api/v1/lists/top-active?${params.toString()}`, { credentials: "same-origin" });
        const json = await res.json().catch(() => null);
        if (id !== reqId.current) return; // resposta obsoleta
        if (!res.ok || !json?.data) throw new Error(json?.error?.message ?? "Falha ao carregar o ranking.");
        const data = json.data as { rows: TopRow[]; has_more: boolean };
        setRows(opts.reset ? data.rows : [...rows, ...data.rows]);
        setHasMore(data.has_more);
        setOffset(nextOffset + data.rows.length);
      } catch (err) {
        if (id === reqId.current) setError(err instanceof Error ? err.message : "Erro inesperado.");
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [companyId, metric, windowDays, status, appliedQ, offset, rows, metricDef],
  );

  // recarrega do zero quando muda empresa/métrica/janela/status/busca
  useEffect(() => {
    if (!companyId) return;
    const t = setTimeout(() => { void load({ reset: true }); }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, metric, windowDays, status, appliedQ]);

  // listas salvas
  const loadSaved = useCallback(async () => {
    if (!companyId) return;
    try {
      const res = await fetch(`/api/v1/lists?company_id=${companyId}`, { credentials: "same-origin" });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.data) setSavedLists(json.data as SavedList[]);
    } catch {
      /* silencioso */
    }
  }, [companyId]);

  useEffect(() => { void loadSaved(); }, [loadSaved]);

  async function saveCurrentView() {
    const name = saveName.trim();
    if (!name || !companyId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/lists", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_id: companyId,
          name,
          metric,
          window_days: metricDef?.recency && windowDays ? Number(windowDays) : null,
          filters: { ...(status ? { status } : {}), ...(appliedQ ? { q: appliedQ } : {}) },
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Falha ao salvar a lista.");
      setSaveName("");
      await loadSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro inesperado.");
    } finally {
      setSaving(false);
    }
  }

  function applySavedList(list: SavedList) {
    setMetric(list.metric);
    setWindowDays(list.window_days != null ? String(list.window_days) : "");
    setStatus(typeof list.filters.status === "string" ? list.filters.status : "");
    const fq = typeof list.filters.q === "string" ? list.filters.q : "";
    setQ(fq);
    setAppliedQ(fq);
  }

  async function removeSavedList(id: string) {
    if (!companyId) return;
    try {
      await fetch(`/api/v1/lists/${id}?company_id=${companyId}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      await loadSaved();
    } catch {
      /* silencioso */
    }
  }

  function exportCsv() {
    const header = [
      "posicao", "nome", "email", "status", "faixa",
      "qtd_depositos", "total_depositado_brl", "qtd_jogadas", "total_apostado_brl",
      "ultima_jogada_em", "ultimo_deposito_em", "metric_value",
    ];
    const base = offset - rows.length;
    const matrix = [
      header,
      ...rows.map((r, i) => [
        String(base + i + 1), r.name, r.email ?? "", r.status, r.faixa ?? "",
        r.qtd_depositos != null ? String(r.qtd_depositos) : "",
        r.total_depositado_brl != null ? String(r.total_depositado_brl) : "",
        r.qtd_jogadas != null ? String(r.qtd_jogadas) : "",
        r.total_apostado_brl != null ? String(r.total_apostado_brl) : "",
        r.ultima_jogada_em ?? "", r.ultimo_deposito_em ?? "",
        r.metric_value != null ? String(r.metric_value) : "",
      ]),
    ];
    const csv = serializeDelimited(matrix, { delimiter: ";" });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `listas_top_movimentacao_${metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!companyId) {
    return (
      <div className="card-panel p-6 text-sm text-zinc-400">
        Cadastre uma empresa para usar o módulo de listas.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filtros */}
      <div className="card-panel flex flex-wrap items-end gap-3 p-4">
        {companies.length > 1 ? (
          <SelectInput
            label="Empresa"
            name="company"
            size="sm"
            className="w-52"
            value={companyId}
            options={companies.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(e) => setCompanyId(e.target.value)}
          />
        ) : null}
        <SelectInput
          label="Métrica"
          name="metric"
          size="sm"
          className="w-64"
          value={metric}
          options={metrics.length
            ? metrics.map((m) => ({ value: m.key, label: m.label }))
            : [{ value: "score_geral", label: "Movimentação geral (score)" }]}
          onChange={(e) => setMetric(e.target.value)}
          helpText={metricDef?.description}
        />
        <SelectInput
          label="Janela (recência)"
          name="window"
          size="sm"
          className="w-40"
          value={metricDef?.recency ? windowDays : ""}
          disabled={!metricDef?.recency}
          options={[
            { value: "", label: "Todo o período" },
            { value: "7", label: "Últimos 7 dias" },
            { value: "30", label: "Últimos 30 dias" },
            { value: "90", label: "Últimos 90 dias" },
            { value: "180", label: "Últimos 180 dias" },
            { value: "365", label: "Último ano" },
          ]}
          onChange={(e) => setWindowDays(e.target.value)}
          helpText={metricDef?.recency ? undefined : "Só se aplica a métricas de recência"}
        />
        <TextInput
          label="Etapa (status)"
          name="status"
          size="sm"
          className="w-40"
          value={status}
          placeholder="ex.: primeiro_deposito"
          onChange={(e) => setStatus(e.target.value)}
        />
        <TextInput
          label="Buscar"
          name="q"
          size="sm"
          className="min-w-44 flex-1"
          value={q}
          placeholder="Nome, e-mail ou telefone…"
          onChange={(e) => setQ(e.target.value)}
          onBlur={() => setAppliedQ(q.trim())}
        />
        <button
          type="button"
          className="btn-ghost-native min-h-8 px-3 text-[11px]"
          onClick={() => setAppliedQ(q.trim())}
        >
          Buscar
        </button>
        {rows.length > 0 ? (
          <button
            type="button"
            className="btn-ghost-native min-h-8 px-3 text-[11px]"
            onClick={exportCsv}
          >
            <Download className="mr-1 inline h-3.5 w-3.5" aria-hidden /> Exportar CSV
          </button>
        ) : null}
      </div>

      {/* Listas salvas */}
      <div className="card-panel flex flex-wrap items-center gap-2 p-3">
        <span className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">Listas salvas</span>
        {savedLists.length === 0 ? (
          <span className="text-xs text-zinc-500">nenhuma ainda — configure os filtros e salve a visão</span>
        ) : (
          savedLists.map((list) => (
            <span key={list.id} className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] py-0.5 pr-1 pl-2.5 text-xs">
              <button type="button" className="text-zinc-300 hover:text-white" onClick={() => applySavedList(list)} title={list.description || list.name}>
                {list.name}
              </button>
              <button
                type="button"
                aria-label={`Excluir lista ${list.name}`}
                className="rounded-full p-0.5 text-zinc-500 hover:text-red-300"
                onClick={() => void removeSavedList(list.id)}
              >
                <Trash2 className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))
        )}
        <span className="ml-auto inline-flex items-center gap-1.5">
          <TextInput
            label=""
            name="save-name"
            size="sm"
            className="w-48"
            value={saveName}
            placeholder="Salvar visão como…"
            onChange={(e) => setSaveName(e.target.value)}
          />
          <button
            type="button"
            className="btn-ghost-native min-h-8 px-3 text-[11px]"
            disabled={saving || saveName.trim().length < 2}
            onClick={() => void saveCurrentView()}
          >
            {saving ? <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
            Salvar
          </button>
        </span>
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {/* Ranking */}
      <div className="card-panel overflow-x-auto p-0">
        <table className="w-full text-left text-sm text-zinc-300">
          <thead className="text-[11px] tracking-wide text-zinc-500 uppercase">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Lead</th>
              <th className="px-3 py-2">Etapa</th>
              <th className="px-3 py-2">Faixa</th>
              <th className="px-3 py-2 text-right">Depósitos</th>
              <th className="px-3 py-2 text-right">Total depositado</th>
              <th className="px-3 py-2 text-right">Jogadas</th>
              <th className="px-3 py-2 text-right">Total apostado</th>
              <th className="px-3 py-2">Últ. jogada</th>
              <th className="px-3 py-2 text-right">{metricDef?.label ?? "Valor"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={10} className="px-3 py-8 text-center text-zinc-500">
                  <Users className="mx-auto mb-2 h-6 w-6 text-zinc-600" aria-hidden />
                  Nenhum lead com movimentação encontrada para esses filtros.
                </td>
              </tr>
            ) : (
              rows.map((r, i) => {
                const rank = offset - rows.length + i + 1;
                return (
                  <tr key={r.id} className="border-t border-white/[0.06] hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold ${metricColor(rank)}`}>
                        {rank <= 3 ? <Trophy className="h-3 w-3" aria-hidden /> : rank}
                      </span>
                    </td>
                    <td className="max-w-56 px-3 py-2">
                      <Link href={`/leads/${r.id}`} className="block truncate font-medium text-white hover:text-sky-300">
                        {r.name}
                      </Link>
                      {r.email ? <span className="block truncate text-[11px] text-zinc-500">{r.email}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-zinc-400">{r.status || "—"}</td>
                    <td className="px-3 py-2 text-xs text-zinc-400">{r.faixa ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.qtd_depositos)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBrl(r.total_depositado_brl)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.qtd_jogadas)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBrl(r.total_apostado_brl)}</td>
                    <td className="px-3 py-2 text-xs text-zinc-400">{fmtDate(r.ultima_jogada_em)}</td>
                    <td className="px-3 py-2 text-right font-semibold text-white tabular-nums">
                      {fmtMetric(metricDef?.unit ?? "score", r.metric_value)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {loading ? (
          <div className="flex items-center justify-center gap-2 border-t border-white/[0.06] px-3 py-3 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Carregando ranking… (bases grandes levam alguns segundos)
          </div>
        ) : hasMore ? (
          <div className="flex justify-center border-t border-white/[0.06] px-3 py-3">
            <button
              type="button"
              className="btn-ghost-native min-h-8 px-4 text-xs"
              onClick={() => void load()}
            >
              Carregar mais
            </button>
          </div>
        ) : null}
      </div>

      <p className="text-xs text-zinc-500">
        Ranking calculado na hora sobre os campos de movimento importados (<code className="rounded bg-white/[0.06] px-1">mov_*</code> no metadata
        dos leads). Totais são acumulado vitalício do snapshot; a janela se aplica às métricas de recência.
        API: <code className="rounded bg-white/[0.06] px-1">GET /api/v1/lists/top-active</code>.
      </p>
    </div>
  );
}