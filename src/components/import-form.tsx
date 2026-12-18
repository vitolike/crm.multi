"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle } from "@heroui/react";
import { ArrowLeft, CheckCircle2, FileSpreadsheet, Loader2, TriangleAlert, Upload } from "lucide-react";
import type { CustomField } from "@/db/schema";
import { createFieldInlineAction } from "@/app/lead-field-actions";
import {
  CheckboxInput,
  FileInput,
  NumberInput,
  SelectInput,
  TextInput,
  TextareaInput,
} from "@/components/form-fields";
import {
  buildLeadFromRow,
  parseDelimited,
  parseJsonTable,
  spreadsheetCellText,
  suggestMapping,
  validateLeadRow,
  chunkRowsByBytes,
  IMPORT_CHUNK_BYTES,
  NATIVE_LEAD_FIELDS,
  serializeDelimited,
  type Delimiter,
  type ParsedTable,
} from "@/lib/leads-io";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors, type WizardStepDef } from "@/components/wizard/wizard-shell";

const MAX_FILE_BYTES = 20 * 1024 * 1024;

type SourceMode = "file" | "paste" | "json";
type DelimiterOption = "auto" | Delimiter;

interface ScopedDefs {
  companyId: string | null;
  nicheId: string;
  fields: CustomField[];
}

interface ImportJob {
  id: string;
  status: string;
  total_rows: number;
  processed_rows: number;
  created: number;
  updated: number;
  skipped: number;
  errors_count: number;
  errors: { row: number; message: string }[];
  progress: number;
}

function tableFromMatrix(matrix: string[][], hasHeader: boolean, headerRow: number): ParsedTable {
  const all = matrix.filter((r, idx, arr) => !(idx === arr.length - 1 && r.every((c) => c.trim() === "")));
  const dataStart = hasHeader ? headerRow + 1 : headerRow;
  let headers: string[];
  if (hasHeader) {
    headers = (all[headerRow] ?? []).map((h, i) => h.trim() || `Coluna ${i + 1}`);
  } else {
    const width = all.slice(dataStart).reduce((m, r) => Math.max(m, r.length), 0);
    headers = Array.from({ length: width }, (_, i) => `Coluna ${i + 1}`);
  }
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  for (let i = dataStart; i < all.length; i++) {
    if (all[i].every((c) => c.trim() === "")) continue;
    const cells = all[i].length >= headers.length ? all[i] : [...all[i], ...Array(headers.length - all[i].length).fill("")];
    rows.push(cells.map((c) => c.trim()));
    rowNumbers.push(i + 1);
  }
  return { headers, rows, rowNumbers, delimiter: "xlsx", hasHeader };
}

const DEDUP_KEY_OPTIONS = [
  { value: "auto", label: "Automática (CPF/e-mail/documento)" },
  { value: "email", label: "E-mail" },
  { value: "phone", label: "Telefone" },
  { value: "cpf", label: "CPF" },
  { value: "document", label: "Documento" },
  { value: "external_id", label: "ID externo (external_id)" },
  { value: "email+phone", label: "E-mail ou telefone" },
];

const DEDUP_ACTION_OPTIONS = [
  { value: "update", label: "Atualizar o existente" },
  { value: "skip", label: "Ignorar a linha" },
  { value: "create", label: "Criar duplicado mesmo assim" },
];

export function ImportForm({
  companies,
  niches,
  fieldDefs,
}: {
  companies: { id: string; name: string }[];
  niches: { id: string; name: string; slug: string; customFields?: CustomField[] }[];
  fieldDefs?: ScopedDefs[];
}) {
  const [stage, setStage] = useState<"wizard" | "execution">("wizard");
  const [shellKey, setShellKey] = useState(0);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [nicheId, setNicheId] = useState(
    niches.find((n) => n.slug === "igaming")?.id ?? niches[0]?.id ?? "",
  );
  const [mode, setMode] = useState<SourceMode>("file");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileHash, setFileHash] = useState<string | null>(null);
  const [sourceText, setSourceText] = useState("");
  const [matrix, setMatrix] = useState<string[][] | null>(null);
  const [fileKind, setFileKind] = useState<"csv" | "txt" | "xlsx" | "json">("csv");
  const [delimiter, setDelimiter] = useState<DelimiterOption>("auto");
  const [hasHeader, setHasHeader] = useState(true);
  const [headerRowText, setHeaderRowText] = useState("1");
  const [parseError, setParseError] = useState<string | null>(null);

  const [defsState, setDefsState] = useState<ScopedDefs[]>(fieldDefs ?? []);
  const [mapping, setMapping] = useState<string[]>([]);
  const [newLabels, setNewLabels] = useState<Record<number, string>>({});
  const [newTypes, setNewTypes] = useState<Record<number, string>>({});
  const [newFieldsCount, setNewFieldsCount] = useState(0);

  const [dedupKey, setDedupKey] = useState("auto");
  const [dedupAction, setDedupAction] = useState("update");
  const [job, setJob] = useState<ImportJob | null>(null);
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const headerRow = Math.max(0, (Number(headerRowText) || 1) - 1);

  const defs: CustomField[] = useMemo(() => {
    const scoped =
      defsState.find((d) => d.nicheId === nicheId && d.companyId === companyId) ??
      defsState.find((d) => d.nicheId === nicheId && d.companyId === null);
    if (scoped) return scoped.fields;
    return niches.find((n) => n.id === nicheId)?.customFields ?? [];
  }, [defsState, nicheId, companyId, niches]);

  const isJsonSource = mode === "json" || (mode === "file" && fileKind === "json");
  const isExcelSource = mode === "file" && fileKind === "xlsx" && matrix !== null;

  const parsed = useMemo<{ table: ParsedTable | null; error: string | null }>(() => {
    try {
      if (isExcelSource && matrix) return { table: tableFromMatrix(matrix, hasHeader, headerRow), error: null };
      if (!sourceText.trim()) return { table: null, error: null };
      if (isJsonSource) return { table: parseJsonTable(JSON.parse(sourceText)), error: null };
      return {
        table: parseDelimited(sourceText, {
          delimiter: delimiter === "auto" ? "auto" : delimiter,
          hasHeader,
          headerRow,
        }),
        error: null,
      };
    } catch (err) {
      return { table: null, error: err instanceof Error ? err.message : "Nao foi possivel ler os dados." };
    }
  }, [sourceText, matrix, isExcelSource, isJsonSource, delimiter, hasHeader, headerRow]);

  const table = parsed.table;
  const headersKey = table ? table.headers.join("\u0001") : "";

  // Sugestao inicial de mapeamento quando os cabecalhos mudam; preserva ajustes
  // do usuario quando so o delimitador muda (mesmos cabecalhos).
  useEffect(() => {
    if (!table) return;
    setMapping((prev) => {
      if (prev.length === table.headers.length && prev.some((m) => m !== "ignore")) return prev;
      return suggestMapping(table.headers, defs);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headersKey]);

  // Trocar empresa/nicho re-sugere o mapeamento com os campos daquele escopo.
  useEffect(() => {
    if (!table) return;
    setMapping(suggestMapping(table.headers, defs));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, nicheId]);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setParseError(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setParseError(`Arquivo muito grande (${(file.size / 1024 / 1024).toFixed(1)} MB). O limite e 20 MB.`);
      return;
    }
    setFileName(file.name);
    setMatrix(null);
    try {
      const hashBuf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      setFileHash([...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join(""));
    } catch {
      setFileHash(null);
    }
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    try {
      if (ext === "xlsx" || ext === "xls") {
        setFileKind("xlsx");
        const ExcelJS = (await import("exceljs")).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const ws = wb.worksheets[0];
        if (!ws) throw new Error("A planilha nao tem nenhuma aba.");
        const values = ws.getSheetValues() as unknown[][];
        const rowsMatrix = values.slice(1).map((r) => (Array.isArray(r) ? r.slice(1) : []).map(spreadsheetCellText));
        setMatrix(rowsMatrix);
        setSourceText("");
      } else if (ext === "json") {
        setFileKind("json");
        setSourceText(await file.text());
      } else {
        setFileKind(ext === "txt" || ext === "tsv" ? "txt" : "csv");
        setSourceText(await file.text());
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Nao foi possivel ler o arquivo.");
    }
  }

  const builtRows = useMemo(() => {
    if (!table) return [] as { rowNumber: number; data: Record<string, unknown> }[];
    const resolved = mapping.map((m) => (m === "__new__" ? "ignore" : m));
    const out: { rowNumber: number; data: Record<string, unknown> }[] = [];
    table.rows.forEach((cells, i) => {
      const data = buildLeadFromRow(cells, resolved);
      if (data) out.push({ rowNumber: table.rowNumbers[i] ?? i + 1, data });
    });
    return out;
  }, [table, mapping]);

  const validation = useMemo(() => {
    const errors: { row: number; messages: string[] }[] = [];
    let valid = 0;
    for (const r of builtRows) {
      const v = validateLeadRow(r.data, defs);
      if (v.ok) valid++;
      else errors.push({ row: r.rowNumber, messages: v.errors });
    }
    return { valid, invalid: errors.length, errors };
  }, [builtRows, defs]);

  /** Cria os campos marcados como __new__ no mapeamento. Retorna a mensagem de erro ou null. */
  async function createNewFields(): Promise<string | null> {
    const newIdx = mapping.map((m, i) => (m === "__new__" ? i : -1)).filter((i) => i >= 0);
    if (newIdx.length === 0) return null;
    setActionError(null);
    const created: { idx: number; key: string; label: string; type: string }[] = [];
    for (const idx of newIdx) {
      const label = (newLabels[idx] ?? table?.headers[idx] ?? "").trim();
      if (!label) {
        const msg = `Informe o rotulo do novo campo da coluna ${idx + 1}.`;
        setActionError(msg);
        return msg;
      }
      const type = newTypes[idx] ?? "text";
      const result = await createFieldInlineAction({ niche_id: nicheId, company_id: companyId || null, label, type });
      if (!result.ok || !result.key) {
        const msg = result.error ?? "Nao foi possivel criar o campo.";
        setActionError(msg);
        return msg;
      }
      created.push({ idx, key: result.key, label, type });
    }
    setNewFieldsCount((n) => n + created.length);
    setDefsState((prev) => {
      const next = [...prev];
      const entryIdx = next.findIndex((d) => d.nicheId === nicheId && d.companyId === (companyId || null));
      const newField = (c: { key: string; label: string; type: string }): CustomField => ({
        key: c.key,
        label: c.label,
        type: (c.type === "boolean" ? "checkbox" : c.type) as CustomField["type"],
      });
      if (entryIdx >= 0) {
        next[entryIdx] = { ...next[entryIdx], fields: [...next[entryIdx].fields, ...created.map(newField)] };
      } else {
        next.push({ companyId: companyId || null, nicheId, fields: created.map(newField) });
      }
      return next;
    });
    setMapping((prev) => {
      const next = [...prev];
      for (const c of created) next[c.idx] = `custom:${c.key}`;
      return next;
    });
    setActionError(null);
    return null;
  }

  async function runImport() {
    setActionError(null);
    setRunning(true);
    setJob(null);
    try {
      const format = mode === "file" ? fileKind : mode === "json" ? "json" : "paste";
      const mappingObj: Record<string, string> = {};
      (table?.headers ?? []).forEach((h, i) => {
        mappingObj[h] = mapping[i] ?? "ignore";
      });
      const allRows = builtRows.map((r) => ({ ...r.data, _row: r.rowNumber }));
      const chunks = chunkRowsByBytes(allRows, IMPORT_CHUNK_BYTES);
      // 1) cria o job com o primeiro chunk (corpo pequeno — cabe na Vercel)
      const res = await fetch("/api/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_id: companyId,
          niche_id: nicheId,
          format,
          filename: fileName,
          file_hash: fileHash,
          mapping: mappingObj,
          dedup_key: dedupKey,
          dedup_action: dedupAction,
          rows: chunks[0] ?? [],
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        data?: ImportJob;
        error?: { message?: string };
      } | null;
      if (!res.ok || !payload?.data) throw new Error(payload?.error?.message ?? "Nao foi possivel criar a importacao.");
      let current = payload.data;
      setJob(current);
      // 2) anexa os chunks restantes (envio em chunks — sem limite de tamanho)
      for (const chunk of chunks.slice(1)) {
        const app = await fetch(`/api/imports/${current.id}/rows`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rows: chunk }),
        });
        const appPayload = (await app.json().catch(() => null)) as {
          data?: ImportJob;
          error?: { message?: string };
        } | null;
        if (!app.ok || !appPayload?.data) {
          throw new Error(appPayload?.error?.message ?? "Falha ao enviar as linhas da importacao.");
        }
        current = appPayload.data;
        setJob(current);
      }
      let guard = Math.ceil(current.total_rows / 500) + 10;
      while ((current.status === "queued" || current.status === "running") && guard-- > 0) {
        const disp = await fetch(`/api/imports/${current.id}/dispatch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ limit: 500 }),
        });
        const dispPayload = (await disp.json().catch(() => null)) as { data?: ImportJob; error?: { message?: string } } | null;
        if (!disp.ok || !dispPayload?.data) throw new Error(dispPayload?.error?.message ?? "Falha ao processar a importacao.");
        current = dispPayload.data;
        setJob(current);
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Erro inesperado na importacao.");
    } finally {
      setRunning(false);
    }
  }

  function downloadErrorsCsv() {
    if (!job) return;
    const csv = serializeDelimited(
      [["linha", "erro"], ...job.errors.map((e) => [e.row, e.message])],
      { delimiter: ";" },
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "erros_importacao.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function resetImport() {
    setStage("wizard");
    setShellKey((k) => k + 1);
    setCompanyId(companies[0]?.id ?? "");
    setNicheId(niches.find((n) => n.slug === "igaming")?.id ?? niches[0]?.id ?? "");
    setMode("file");
    setFileName(null);
    setFileHash(null);
    setSourceText("");
    setMatrix(null);
    setFileKind("csv");
    setDelimiter("auto");
    setHasHeader(true);
    setHeaderRowText("1");
    setParseError(null);
    setMapping([]);
    setNewLabels({});
    setNewTypes({});
    setNewFieldsCount(0);
    setDedupKey("auto");
    setDedupAction("update");
    setJob(null);
    setRunning(false);
    setActionError(null);
  }

  const mappingOptions = useMemo(
    () => [
      { value: "ignore", label: "Ignorar coluna" },
      ...NATIVE_LEAD_FIELDS.map((f) => ({ value: f.key, label: `Nativo: ${f.label}` })),
      { value: "metadata:tags", label: "Tags" },
      { value: "metadata:external_id", label: "ID externo (external_id)" },
      ...defs.map((d) => ({ value: `custom:${d.key}`, label: `Campo: ${d.label} (${d.key})` })),
      { value: "__new__", label: "+ Criar novo campo…" },
    ],
    [defs],
  );

  const effectiveParseError = parseError ?? parsed.error;

  const steps: WizardStepDef[] = [
    { id: "contexto", title: "Contexto", description: "Empresa e nicho de destino dos leads importados." },
    { id: "arquivo", title: "Arquivo", description: "CSV, TXT, Excel ou JSON — por arquivo ou colando o conteúdo." },
    { id: "mapeamento", title: "Mapeamento", description: "Ligue cada coluna a um campo do lead, configure a deduplicação e confira os erros por linha." },
    { id: "confirmar", title: "Confirmar", description: "Confira o resumo e importe. O processamento roda em lotes com relatório ao final." },
  ];

  const validateById = async (stepId: string, _form: HTMLFormElement): Promise<WizardFieldErrors> => {
    void _form;
    if (stepId === "contexto") {
      const errs: WizardFieldErrors = {};
      if (!companyId) errs.company_id = "Selecione a empresa de destino.";
      if (!nicheId) errs.niche_id = "Selecione o nicho de destino.";
      return errs;
    }
    if (stepId === "arquivo") {
      const field = mode === "file" ? "import_file" : "import_text";
      if (effectiveParseError) return { [field]: effectiveParseError };
      if (!table || table.rows.length === 0) {
        return { [field]: "Escolha um arquivo ou cole os dados para continuar." };
      }
      return {};
    }
    if (stepId === "mapeamento") {
      if (mapping.some((m) => m === "__new__")) {
        const msg = await createNewFields();
        if (msg) return { mapping: msg };
        return {};
      }
      if (builtRows.length === 0) {
        return { mapping: "Nenhuma linha utilizável foi mapeada. Mapeie ao menos a coluna do nome do lead." };
      }
      if (validation.valid === 0) {
        return { mapping: "Todas as linhas têm erro (veja a lista abaixo). Confira o mapeamento — provavelmente a coluna do nome não está ligada ao campo Nome." };
      }
      return {};
    }
    if (stepId === "confirmar") {
      for (const id of ["contexto", "arquivo", "mapeamento"]) {
        const errs = await validateById(id, _form);
        if (Object.keys(errs).length) return errs;
      }
    }
    return {};
  };

  const fieldStepMap: Record<string, string> = {
    company_id: "contexto",
    niche_id: "contexto",
    import_file: "arquivo",
    import_text: "arquivo",
    import_delimiter: "arquivo",
    import_header_row: "arquivo",
    import_has_header: "arquivo",
    mapping: "mapeamento",
    dedup_key: "mapeamento",
    dedup_action: "mapeamento",
  };

  const dedupKeyLabel = DEDUP_KEY_OPTIONS.find((o) => o.value === dedupKey)?.label ?? dedupKey;
  const dedupActionLabel = DEDUP_ACTION_OPTIONS.find((o) => o.value === dedupAction)?.label ?? dedupAction;

  const panels = [
    <div key="contexto" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <SelectInput
            id="import-company"
            name="company_id"
            label="Empresa"
            required
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            options={companies.map((c) => ({ value: c.id, label: c.name }))}
          />
          <FieldHelp>Os leads importados são deduplicados dentro desta empresa.</FieldHelp>
          <FieldError name="company_id" />
        </div>
        <div>
          <SelectInput
            id="import-niche"
            name="niche_id"
            label="Nicho"
            required
            value={nicheId}
            onChange={(e) => setNicheId(e.target.value)}
            options={niches.map((n) => ({ value: n.id, label: n.name }))}
          />
          <FieldHelp>Define os campos extras disponíveis no mapeamento.</FieldHelp>
          <FieldError name="niche_id" />
        </div>
      </div>
    </div>,

    <div key="arquivo" className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Fonte dos dados">
        {(
          [
            ["file", "Arquivo (CSV, TXT, Excel, JSON)"],
            ["paste", "Colar texto"],
            ["json", "Colar JSON"],
          ] as [SourceMode, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={mode === value ? "btn-primary-native h-10 px-4 text-sm" : "btn-ghost-native h-10 px-4 text-sm"}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "file" ? (
        <div>
          <FileInput
            id="import-file"
            name="import_file"
            label="Arquivo"
            accept=".csv,.tsv,.txt,.xlsx,.xls,.json,text/csv,text/plain,application/json"
            helpText={`CSV/TXT com BOM e delimitador , ; tab ou |, Excel (.xlsx/.xls) ou JSON. Limite de 20 MB. ${fileName ? `Selecionado: ${fileName}` : ""}`}
            onChange={(e) => void onFile(e as React.ChangeEvent<HTMLInputElement>)}
          />
          <FieldError name="import_file" />
        </div>
      ) : (
        <div>
          <TextareaInput
            id="import-text"
            name="import_text"
            label={mode === "json" ? "Cole o JSON (array de objetos)" : "Cole os dados (CSV/TXT/TSV)"}
            rows={6}
            className="font-mono text-xs"
            placeholder={mode === "json" ? `[{"name":"Maria Silva","email":"maria@exemplo.com"}]` : "nome,email,telefone\nMaria Silva,maria@exemplo.com,11999990000"}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
          />
          <FieldError name="import_text" />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <SelectInput
          id="import-delimiter"
          name="import_delimiter"
          label="Delimitador"
          value={delimiter}
          disabled={isJsonSource || isExcelSource}
          onChange={(e) => setDelimiter(e.target.value as DelimiterOption)}
          helpText={isExcelSource ? "Nao se aplica a Excel." : isJsonSource ? "Nao se aplica a JSON." : undefined}
          options={[
            { value: "auto", label: "Detectar automaticamente" },
            { value: ",", label: ", (virgula)" },
            { value: ";", label: "; (ponto-e-virgula)" },
            { value: "\t", label: "Tab" },
            { value: "|", label: "| (pipe)" },
          ]}
        />
        <NumberInput
          id="import-header-row"
          name="import_header_row"
          label="Linha do cabecalho (1 = primeira)"
          value={headerRowText}
          min={1}
          onChange={(e) => setHeaderRowText(e.target.value)}
        />
        <div className="flex items-end pb-1">
          <CheckboxInput
            id="import-has-header"
            name="import_has_header"
            label="Primeira linha e cabecalho"
            checked={hasHeader}
            onChange={(e) => setHasHeader(e.target.checked)}
          />
        </div>
      </div>

      {effectiveParseError ? (
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          {effectiveParseError}
        </div>
      ) : table ? (
        <p role="status" className="flex items-center gap-2 text-sm text-emerald-300">
          <FileSpreadsheet className="h-4 w-4" aria-hidden />
          {table.rows.length} linha(s), {table.headers.length} coluna(s) reconhecida(s)
          {table.delimiter && table.delimiter !== "json" && table.delimiter !== "xlsx" ? ` (delimitador "${table.delimiter === "\t" ? "tab" : table.delimiter}")` : ""}.
        </p>
      ) : null}
    </div>,

    <div key="mapeamento" className="space-y-4">
      {actionError ? (
        <Alert status="danger">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível continuar</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </AlertContent>
        </Alert>
      ) : null}

      {table ? (
        <details open className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
          <summary className="cursor-pointer text-sm font-medium text-zinc-200">
            Prévia dos dados — primeiras {Math.min(20, table.rows.length)} de {table.rows.length} linhas
          </summary>
          <div className="scroll-thin mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead>
                <tr className="text-zinc-500 uppercase">
                  {table.headers.map((h, i) => (
                    <th key={i} className="pr-3 pb-2 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {table.rows.slice(0, 20).map((row, r) => (
                  <tr key={r} className="text-zinc-300">
                    {table.headers.map((_, c) => (
                      <td key={c} className="py-1.5 pr-3">{row[c] || "—"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      <p className="text-sm text-zinc-400">
        Para cada coluna, escolha o campo do lead. Você pode ignorar colunas ou criar um campo novo na hora —
        ele passa a existir no admin de campos, nos formulários e nas próximas importações.
      </p>
      <div className="space-y-3">
        {(table?.headers ?? []).map((header, idx) => {
          const target = mapping[idx] ?? "ignore";
          const isNew = target === "__new__";
          return (
            <div key={idx} className="grid items-end gap-3 rounded-2xl border border-zinc-800 bg-white/[0.03] p-3 sm:grid-cols-[1fr_1.2fr]">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-100">{header}</p>
                <p className="truncate text-xs text-zinc-500">ex.: {table?.rows.find((r) => r[idx])?.[idx] ?? "—"}</p>
              </div>
              <div className="space-y-2">
                <SelectInput
                  id={`map-${idx}`}
                  name={`map_${idx}`}
                  label={`Destino de "${header}"`}
                  value={target}
                  onChange={(e) =>
                    setMapping((prev) => {
                      const next = [...prev];
                      next[idx] = e.target.value;
                      return next;
                    })
                  }
                  options={mappingOptions}
                />
                {isNew ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextInput
                      id={`new-label-${idx}`}
                      name={`new_label_${idx}`}
                      label="Rotulo do novo campo"
                      required
                      value={newLabels[idx] ?? header}
                      onChange={(e) => setNewLabels((p) => ({ ...p, [idx]: e.target.value }))}
                    />
                    <SelectInput
                      id={`new-type-${idx}`}
                      name={`new_type_${idx}`}
                      label="Tipo"
                      value={newTypes[idx] ?? "text"}
                      onChange={(e) => setNewTypes((p) => ({ ...p, [idx]: e.target.value }))}
                      options={["text", "email", "phone", "number", "date", "textarea", "url", "checkbox"].map((t) => ({ value: t, label: t }))}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      <FieldError name="mapping" />

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectInput
          id="import-dedup-key"
          name="dedup_key"
          label="Chave de deduplicação"
          value={dedupKey}
          onChange={(e) => setDedupKey(e.target.value)}
          helpText="Auto: CPF, e-mail ou documento. email+phone: qualquer um dos dois casa."
          options={DEDUP_KEY_OPTIONS}
        />
        <SelectInput
          id="import-dedup-action"
          name="dedup_action"
          label="Quando ja existir um lead"
          value={dedupAction}
          onChange={(e) => setDedupAction(e.target.value)}
          options={DEDUP_ACTION_OPTIONS}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-3" aria-live="polite">
        <div className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
          <p className="text-2xl font-bold text-zinc-50">{builtRows.length}</p>
          <p className="text-xs text-zinc-400">linha(s) mapeada(s)</p>
        </div>
        <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.06] p-4">
          <p className="text-2xl font-bold text-emerald-300">{validation.valid}</p>
          <p className="text-xs text-zinc-400">válida(s) na pré-validação</p>
        </div>
        <div className="rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-4">
          <p className="text-2xl font-bold text-red-300">{validation.invalid}</p>
          <p className="text-xs text-zinc-400">com erro (relatadas ao final)</p>
        </div>
      </div>

      {validation.errors.length > 0 ? (
        <div className="scroll-thin max-h-56 space-y-1.5 overflow-y-auto rounded-2xl border border-red-400/20 bg-red-400/[0.05] p-4 text-sm text-red-200">
          <p className="flex items-center gap-2 font-medium"><TriangleAlert className="h-4 w-4" aria-hidden /> Problemas encontrados:</p>
          {validation.errors.slice(0, 50).map((e) => (
            <p key={e.row}>Linha {e.row}: {e.messages.join(" ")}</p>
          ))}
          {validation.errors.length > 50 ? <p>… e mais {validation.errors.length - 50} linha(s).</p> : null}
        </div>
      ) : null}
    </div>,

    <div key="confirmar" className="space-y-4">
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        {[
          ["Empresa", companies.find((c) => c.id === companyId)?.name ?? "—"],
          ["Nicho", niches.find((n) => n.id === nicheId)?.name ?? "—"],
          ["Fonte", fileName ?? (mode === "json" ? "JSON colado" : mode === "paste" ? "Texto colado" : "—")],
          ["Linhas mapeadas", String(builtRows.length)],
          ["Válidas na pré-validação", String(validation.valid)],
          ["Com erro (serão relatadas, não importadas)", String(validation.invalid)],
          ...(newFieldsCount > 0 ? [["Campos novos criados", String(newFieldsCount)] as [string, string]] : []),
          ["Chave de deduplicação", dedupKeyLabel],
          ["Se já existir lead", dedupActionLabel],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words text-zinc-100">{value}</dd>
          </div>
        ))}
      </dl>
      {validation.invalid > 0 && (
        <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          {validation.invalid} linha(s) têm erro e não serão importadas — elas aparecem no relatório ao final (com CSV de erros para baixar). As demais {validation.valid} linha(s) serão processadas em lotes.
        </p>
      )}
      <p className="text-xs text-zinc-500">
        O processamento roda em lotes de 500 e pode ser retomado deste painel. Ao concluir, você recebe o relatório de criados/atualizados/ignorados/erros.
      </p>
    </div>,
  ];

  if (stage === "execution") {
    return (
      <section aria-label="Execucao e relatorio" className="space-y-4">
        {running || job ? (
          <>
            <div>
              <div className="flex items-center justify-between text-sm">
                <p className="font-medium text-zinc-100" role="status">
                  {job?.status === "completed" ? "Importação concluída" : "Importando em lotes de 500…"}
                </p>
                <p className="text-zinc-400">{job?.processed_rows ?? 0} de {job?.total_rows ?? builtRows.length} ({job?.progress ?? 0}%)</p>
              </div>
              <div
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={job?.progress ?? 0}
                aria-label="Progresso da importacao"
              >
                <div className="h-full rounded-full bg-[#0a84ff] transition-[width] duration-300" style={{ width: `${job?.progress ?? 0}%` }} />
              </div>
            </div>
            {job ? (
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
                  <p className="text-2xl font-bold text-zinc-50">{job.created}</p>
                  <p className="text-xs text-zinc-400">criado(s)</p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
                  <p className="text-2xl font-bold text-zinc-50">{job.updated}</p>
                  <p className="text-xs text-zinc-400">atualizado(s)</p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
                  <p className="text-2xl font-bold text-zinc-50">{job.skipped}</p>
                  <p className="text-xs text-zinc-400">ignorado(s)</p>
                </div>
                <div className="rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-4">
                  <p className="text-2xl font-bold text-red-300">{job.errors_count}</p>
                  <p className="text-xs text-zinc-400">com erro</p>
                </div>
              </div>
            ) : null}
            {job && job.status === "completed" ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="flex items-center gap-2 text-sm text-emerald-300" role="status">
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Concluído. Veja os leads importados na listagem.
                </p>
                <a href="/leads" className="btn-ghost-native">Ver leads</a>
                {job.errors.length > 0 ? (
                  <button type="button" className="btn-ghost-native" onClick={downloadErrorsCsv}>
                    Baixar CSV de erros ({job.errors.length})
                  </button>
                ) : null}
              </div>
            ) : null}
            {running ? (
              <p className="flex items-center gap-2 text-sm text-zinc-400" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Processando… você pode deixar esta tela aberta acompanhando o progresso.
              </p>
            ) : null}
            {job && job.errors.length > 0 ? (
              <div className="scroll-thin max-h-56 space-y-1.5 overflow-y-auto rounded-2xl border border-red-400/20 bg-red-400/[0.05] p-4 text-sm text-red-200">
                {job.errors.slice(0, 100).map((e, i) => (
                  <p key={i}>Linha {e.row}: {e.message}</p>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <div className="space-y-3">
            {actionError ? (
              <Alert status="danger">
                <AlertIndicator />
                <AlertContent>
                  <AlertTitle>Não foi possível importar</AlertTitle>
                  <AlertDescription>{actionError}</AlertDescription>
                </AlertContent>
              </Alert>
            ) : (
              <p className="text-sm text-zinc-400">Iniciando importação…</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          {!running && !job ? (
            <button type="button" className="btn-ghost-native" onClick={() => setStage("wizard")}>
              <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar ao wizard
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn-ghost-native" disabled={running} onClick={resetImport}>
            Nova importação
          </button>
        </div>
      </section>
    );
  }

  return (
    <WizardShell
      key={shellKey}
      steps={steps}
      validateStep={validateById}
      fieldStepMap={fieldStepMap}
      analyticsFormId="import"
      submitLabel={builtRows.length ? `Importar ${builtRows.length} linha(s)` : "Importar leads"}
      pending={running}
      pendingLabel="Importando…"
      cancelHref="/leads"
      onFinalSubmit={() => {
        setStage("execution");
        void runImport();
      }}
    >
      {panels}
    </WizardShell>
  );
}
