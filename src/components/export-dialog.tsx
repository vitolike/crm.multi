"use client";

import { useMemo, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { CheckboxInput, SelectInput, SwitchInput } from "@/components/form-fields";

export interface ExportColumnOption {
  key: string;
  label: string;
}

/**
 * Exportar leads: formato (csv/xlsx/json/txt/tsv), delimitador, selecao de
 * colunas ordenavel pela ordem dos checkboxes, campos inativos e respeito aos
 * filtros atuais. Pequeno gera na hora; grande vai para a fila (202) e o
 * download e disparado assim que o job fica ready (link valido por 24h).
 */
export function ExportDialog({
  filters,
  columns,
  defaultSelectedKeys,
}: {
  filters: Record<string, unknown>;
  columns: ExportColumnOption[];
  /** Preselecao (ex.: colunas visiveis na tabela). */
  defaultSelectedKeys?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState("csv");
  const [delimiter, setDelimiter] = useState(";");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(defaultSelectedKeys ?? columns.map((c) => c.key)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ filename?: string | null; rowCount?: number | null; url: string } | null>(null);

  const orderedColumns = useMemo(() => columns.filter((c) => selected.has(c.key)), [columns, selected]);

  const toggle = (key: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  async function downloadJob(id: string, filename?: string | null, rowCount?: number | null) {
    const url = `/api/export/${id}`;
    setDone({ filename, rowCount, url });
    const a = document.createElement("a");
    a.href = url;
    a.download = filename ?? "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function runExport() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const cleanFilters = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== ""));
      const res = await fetch("/api/export/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filters: cleanFilters,
          columns: orderedColumns.map((c) => c.key),
          format,
          delimiter: format === "csv" || format === "txt" || format === "tsv" ? delimiter : undefined,
          include_inactive: includeInactive,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { id: string; status: string; filename?: string | null; row_count?: number | null };
        error?: { message?: string };
      } | null;
      if (!res.ok || !payload?.data) {
        throw new Error(payload?.error?.message ?? "Nao foi possivel gerar a exportacao.");
      }
      let job = payload.data;
      if (job.status !== "ready") {
        const disp = await fetch(`/api/export/${job.id}/dispatch`, { method: "POST" });
        const dispPayload = (await disp.json().catch(() => null)) as typeof payload;
        if (!disp.ok || !dispPayload?.data) {
          throw new Error(dispPayload?.error?.message ?? "Falha ao gerar a exportacao em segundo plano.");
        }
        job = dispPayload.data;
      }
      await downloadJob(job.id, job.filename, job.row_count);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro inesperado na exportacao.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn-ghost-native" onClick={() => setOpen(true)}>
        <Download className="h-4 w-4" aria-hidden /> Exportar
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="export-title">
          <div className="w-full max-w-lg rounded-[20px] border border-white/[0.09] bg-[#0b0f1a] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="export-title" className="text-base font-bold text-zinc-50">
                  Exportar leads
                </h2>
                <p className="mt-1 text-sm text-zinc-400">
                  Respeita os filtros atuais da listagem. Grandes volumes geram em segundo plano (link valido por 24h).
                </p>
              </div>
              <button type="button" className="btn-ghost-native h-9 px-2.5" onClick={() => setOpen(false)} aria-label="Fechar exportacao">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectInput
                  id="export-format"
                  name="export_format"
                  label="Formato"
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                  options={[
                    { value: "csv", label: "CSV (Excel)" },
                    { value: "xlsx", label: "Excel (.xlsx)" },
                    { value: "json", label: "JSON" },
                    { value: "txt", label: "TXT delimitado" },
                    { value: "tsv", label: "TSV (copiar p/ planilha)" },
                  ]}
                />
                <SelectInput
                  id="export-delimiter"
                  name="export_delimiter"
                  label="Delimitador"
                  value={delimiter}
                  disabled={format === "json" || format === "xlsx" || format === "tsv"}
                  onChange={(e) => setDelimiter(e.target.value)}
                  options={[
                    { value: ";", label: "; (ponto-e-virgula)" },
                    { value: ",", label: ", (virgula)" },
                    { value: "\t", label: "Tab" },
                    { value: "|", label: "| (pipe)" },
                  ]}
                />
              </div>

              <fieldset>
                <legend className="field-label">Colunas ({orderedColumns.length} selecionada(s))</legend>
                <div className="flex gap-2 pb-2">
                  <button
                    type="button"
                    className="btn-ghost-native h-8 px-3 text-xs"
                    onClick={() => setSelected(new Set(columns.map((c) => c.key)))}
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    className="btn-ghost-native h-8 px-3 text-xs"
                    onClick={() => setSelected(new Set(defaultSelectedKeys ?? []))}
                  >
                    Somente visíveis
                  </button>
                  <button type="button" className="btn-ghost-native h-8 px-3 text-xs" onClick={() => setSelected(new Set())}>
                    Nenhuma
                  </button>
                </div>
                <div className="scroll-thin max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {columns.map((c) => (
                    <CheckboxInput
                      key={c.key}
                      id={`export-col-${c.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
                      name={`export_col_${c.key}`}
                      label={c.label}
                      checked={selected.has(c.key)}
                      onChange={(e) => toggle(c.key, e.target.checked)}
                    />
                  ))}
                </div>
              </fieldset>

              <SwitchInput
                id="export-include-inactive"
                name="export_include_inactive"
                label="Incluir campos desativados"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
              />

              {error ? (
                <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
                  {error}
                </div>
              ) : null}
              {done ? (
                <div role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
                  Exportação pronta{done.rowCount != null ? ` (${done.rowCount} registro(s))` : ""}:{" "}
                  <a href={done.url} className="underline" download={done.filename ?? undefined}>
                    {done.filename ?? "baixar arquivo"}
                  </a>{" "}
                  (link válido por 24h)
                </div>
              ) : null}

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button type="button" className="btn-ghost-native" onClick={() => setOpen(false)} disabled={busy}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-primary-native"
                  onClick={() => void runExport()}
                  disabled={busy || orderedColumns.length === 0}
                >
                  {busy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Gerando…
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" aria-hidden /> Gerar e baixar
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
