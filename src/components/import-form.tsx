"use client";

import { useActionState, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button } from "@heroui/react";
import { FileUp, Upload } from "lucide-react";
import { importLeadsAction } from "@/app/actions";
import type { FormState } from "@/app/actions";

interface ImportRow {
  name: string;
  email?: string;
  cpf?: string;
  phone?: string;
  document?: string;
}

const initialState: FormState = {};

/** Parser CSV minimo (aspas tratadas; delimitador , ou ; detectado pelo cabecalho). */
function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const normalizeHeader = (h: string) =>
  h
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const FIELD_MAP: Record<string, keyof ImportRow> = {
  nome: "name",
  name: "name",
  email: "email",
  "e-mail": "email",
  cpf: "cpf",
  telefone: "phone",
  phone: "phone",
  documento: "document",
  document: "document",
};

function parseCsv(text: string): ImportRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return [];
  const delim = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const headers = splitLine(lines[0], delim).map(normalizeHeader);
  const indexByField = new Map<keyof ImportRow, number>();
  headers.forEach((h, idx) => {
    const field = FIELD_MAP[h];
    if (field && !indexByField.has(field)) indexByField.set(field, idx);
  });
  if (!indexByField.has("name")) return [];
  const rows: ImportRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, delim);
    const get = (f: keyof ImportRow) => {
      const idx = indexByField.get(f);
      return idx === undefined ? undefined : cells[idx] || undefined;
    };
    const name = get("name");
    if (!name) continue;
    rows.push({ name, email: get("email"), cpf: get("cpf"), phone: get("phone"), document: get("document") });
  }
  return rows;
}

export function ImportForm({
  companies,
  niches,
}: {
  companies: { id: string; name: string }[];
  niches: { id: string; name: string; slug: string }[];
}) {
  const [state, formAction, pending] = useActionState(importLeadsAction, initialState);
  const [rows, setRows] = useState<ImportRow[]>([]);

  function applyText(text: string) {
    setRows(text.trim() ? parseCsv(text) : []);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) applyText(await file.text());
  }

  return (
    <form action={formAction} className="space-y-5">
      {state.error && (
        <Alert status="danger">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível importar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="import-company">Empresa *</label>
          <select id="import-company" name="company_id" required defaultValue={companies[0]?.id ?? ""} className="field-input">
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="import-niche">Nicho *</label>
          <select
            id="import-niche"
            name="niche_id"
            required
            defaultValue={niches.find((n) => n.slug === "igaming")?.id ?? niches[0]?.id ?? ""}
            className="field-input"
          >
            {niches.map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="field-label" htmlFor="import-file">Arquivo CSV</label>
        <label
          htmlFor="import-file"
          className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed border-zinc-700 bg-white/[0.03] px-4 py-8 text-center transition hover:border-blue-500/50 hover:bg-blue-500/5"
        >
          <FileUp className="h-8 w-8 text-blue-300" aria-hidden />
          <span className="text-sm font-medium text-zinc-200">Escolher arquivo .csv</span>
          <span className="text-xs text-zinc-500">ou cole o conteúdo no campo abaixo</span>
        </label>
        <input id="import-file" type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={onFile} />
      </div>

      <div>
        <label className="field-label" htmlFor="import-text">Ou cole o CSV</label>
        <textarea
          id="import-text"
          rows={5}
          className="field-input font-mono text-xs"
          placeholder={"nome,email,cpf,telefone\nMaria Silva,maria@exemplo.com,12345678901,+5511999990000"}
          onChange={(e) => applyText(e.target.value)}
        />
        <p className="mt-1 text-xs text-zinc-500">
          Primeira linha é o cabeçalho: <span className="font-mono">nome, email, cpf, telefone, documento</span> (separador , ou ;).
        </p>
      </div>

      <input type="hidden" name="rows_json" value={JSON.stringify(rows)} readOnly />

      {rows.length > 0 && (
        <div className="rounded-2xl border border-zinc-800 bg-white/[0.03] p-4">
          <p className="mb-3 text-sm font-medium text-zinc-200">
            {rows.length} linha(s) reconhecida(s) — prévia:
          </p>
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="text-zinc-500 uppercase">
                  <th className="pb-2 pr-3 font-semibold">Nome</th>
                  <th className="pb-2 pr-3 font-semibold">E-mail</th>
                  <th className="pb-2 pr-3 font-semibold">CPF</th>
                  <th className="pb-2 font-semibold">Telefone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {rows.slice(0, 5).map((r, i) => (
                  <tr key={i} className="text-zinc-300">
                    <td className="py-1.5 pr-3">{r.name}</td>
                    <td className="py-1.5 pr-3">{r.email ?? "—"}</td>
                    <td className="py-1.5 pr-3">{r.cpf ?? "—"}</td>
                    <td className="py-1.5">{r.phone ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Button type="submit" variant="primary" size="lg" isDisabled={pending || rows.length === 0}>
        <Upload className="h-4 w-4" aria-hidden />
        {pending ? "Importando…" : rows.length > 0 ? `Importar ${rows.length} lead(s)` : "Importar leads"}
      </Button>
      <p className="text-xs text-zinc-500">
        Deduplicação pela mesma regra da API: CPF, e-mail ou documento repetidos na empresa atualizam o lead existente.
        Score é calculado automaticamente quando a linha traz contato completo. Máximo de 2.000 linhas por envio.
      </p>
    </form>
  );
}
