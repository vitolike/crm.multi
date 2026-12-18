/**
 * Leads I/O puro (sem banco, sem DOM): parsing de arquivos colados/enviados,
 * normalizacao (e-mail/telefone/tags), validacao de campos dinamicos,
 * protecao contra CSV injection e serializacao de exportacao.
 * Usado pelo wizard de importacao (cliente), pelos jobs (servidor) e testes.
 */
import { isValidCpf, onlyDigits } from "./format";

/* ------------------------------------------------------------------ tipos */

export type Delimiter = "," | ";" | "\t" | "|";

export interface ParsedTable {
  /** Cabecalhos (ou "Coluna 1..N" quando nao ha cabecalho). */
  headers: string[];
  /** Linhas de dados (sem o cabecalho). */
  rows: string[][];
  /** Numero da linha de cada row no arquivo original (1-based, p/ relatorio). */
  rowNumbers: number[];
  delimiter: string;
  hasHeader: boolean;
}

export interface ParseOptions {
  /** "auto" detecta pelo conteudo. Default "auto". */
  delimiter?: "auto" | Delimiter;
  /** Default true. */
  hasHeader?: boolean;
  /** Indice 0-based da linha que contem o cabecalho (linhas acima sao ignoradas). Default 0. */
  headerRow?: number;
}

export interface FieldDefLike {
  key: string;
  label: string;
  type: string;
  options?: (string | { value: string; label: string })[] | null;
  required?: boolean | null;
  validation_rules?: {
    min?: number;
    max?: number;
    min_length?: number;
    max_length?: number;
    regex?: string;
    mask?: string;
  } | null;
}

/** Chaves de metadata que sao do sistema (nao sao "custom_fields"). */
export const SYSTEM_METADATA_KEYS = new Set(["tags", "follow_up_at"]);

export function isSystemMetadataKey(key: string): boolean {
  return SYSTEM_METADATA_KEYS.has(key) || key.startsWith("optout");
}

/** metadata -> custom_fields (o que a API expoe como custom_fields). */
export function extractCustomFields(
  metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(metadata ?? {})) {
    if (!isSystemMetadataKey(k)) out[k] = v;
  }
  return out;
}

/* -------------------------------------------------------------- normalizar */

export function normalizeEmail(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim().toLowerCase();
  return s === "" ? null : s;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: unknown): boolean {
  const e = normalizeEmail(value);
  return !!e && e.length <= 254 && EMAIL_RE.test(e);
}

/**
 * Normaliza telefone para E.164 ("+5511999990000"). Sem DDI assume Brasil
 * (padrao da casa). Retorna null quando nao da para montar um E.164 valido
 * (8-15 digitos apos o +).
 */
export function normalizePhoneToE164(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const digits = onlyDigits(raw);
  if (!digits) return null;
  if (raw.startsWith("+")) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith("55")) {
    return `+55${digits}`;
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    return `+${digits}`;
  }
  if (digits.length >= 8 && digits.length <= 15 && digits.startsWith("55")) {
    return `+${digits}`;
  }
  return null;
}

export function normalizeTags(value: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(value)) parts.push(...value.map(String));
  else if (value !== null && value !== undefined) parts.push(...String(value).split(/[,;|]/));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().toLowerCase();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** Remove a protecao de CSV injection aplicada na exportacao (ao importar). */
export function unsanitizeCsvCell(value: string): string {
  return /^'([=+\-@])/.test(value) ? value.slice(1) : value;
}

/**
 * Protege celulas contra CSV/formula injection na saida (e no CSV de erros):
 * prefixa ' quando a celula comeca (apos espacos) com =, @, ou +/- seguido de
 * letra/"(" — o telefone +55... (digito apos +) nao e alterado.
 */
export function sanitizeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (/^\s*=/.test(text) || /^\s*@/.test(text) || /^\s*[+\-]\s*[A-Za-z(]/.test(text) || /^[\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

/* ------------------------------------------------------------------ campos */

export function slugifyFieldKey(label: string): string {
  const slug = label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  if (!slug) return "campo";
  return /^[a-z]/.test(slug) ? slug : `campo_${slug}`;
}

export function normalizeHeaderKey(header: string): string {
  return header
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function optionValues(def: FieldDefLike): string[] {
  return (def.options ?? []).map((o) => (typeof o === "string" ? o : o.value));
}

export type CoerceResult = { ok: true; value: unknown } | { ok: false; error: string };

function emptyValue(raw: unknown): boolean {
  return (
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "") ||
    (Array.isArray(raw) && raw.length === 0)
  );
}

/**
 * Coerce + valida um valor contra a definicao do campo dinamico.
 * Valor vazio e ok (value=undefined) salvo se required.
 */
export function validateCustomFieldValue(def: FieldDefLike, raw: unknown): CoerceResult {
  const type = def.type === "boolean" ? "checkbox" : def.type;
  const rules = def.validation_rules ?? {};

  if (emptyValue(raw)) {
    if (def.required) return { ok: false, error: `Informe "${def.label}" (campo obrigatorio).` };
    return { ok: true, value: undefined };
  }

  if (type === "checkbox") {
    if (typeof raw === "boolean") return { ok: true, value: raw };
    const s = String(raw).trim().toLowerCase();
    if (["true", "on", "1", "sim", "yes"].includes(s)) return { ok: true, value: true };
    if (["false", "off", "0", "nao", "não", "no"].includes(s)) return { ok: true, value: false };
    return { ok: false, error: `"${def.label}" deve ser sim ou nao.` };
  }

  if (type === "number") {
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n)) return { ok: false, error: `"${def.label}" deve ser um numero.` };
    if (rules.min !== undefined && n < rules.min) return { ok: false, error: `"${def.label}" deve ser >= ${rules.min}.` };
    if (rules.max !== undefined && n > rules.max) return { ok: false, error: `"${def.label}" deve ser <= ${rules.max}.` };
    return { ok: true, value: n };
  }

  if (type === "date") {
    const s = String(raw).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const d = m ? new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) : new Date(s);
    if (Number.isNaN(d.getTime()) || (m && d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}`)) {
      return { ok: false, error: `"${def.label}" deve ser uma data valida (AAAA-MM-DD).` };
    }
    return { ok: true, value: d.toISOString().slice(0, 10) };
  }

  if (type === "email") {
    const e = normalizeEmail(raw);
    if (!e || !isValidEmail(e)) return { ok: false, error: `"${def.label}" deve ser um e-mail valido.` };
    return { ok: true, value: e };
  }

  if (type === "phone") {
    const p = normalizePhoneToE164(raw);
    if (!p) return { ok: false, error: `"${def.label}" deve ser um telefone valido com DDD (ex.: 11999990000 ou +5511999990000).` };
    return { ok: true, value: p };
  }

  if (type === "url") {
    const s = String(raw).trim();
    try {
      const u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocolo");
    } catch {
      return { ok: false, error: `"${def.label}" deve ser uma URL valida (http/https).` };
    }
    return { ok: true, value: s };
  }

  if (type === "select") {
    const s = String(raw).trim();
    const opts = optionValues(def);
    if (opts.length > 0 && !opts.includes(s)) {
      return { ok: false, error: `"${def.label}" deve ser uma das opcoes: ${opts.join(", ")}.` };
    }
    return { ok: true, value: s };
  }

  if (type === "multiselect") {
    const arr = Array.isArray(raw)
      ? raw.map(String)
      : String(raw).split(/[,;|]/).map((s) => s.trim()).filter(Boolean);
    const opts = optionValues(def);
    if (opts.length > 0) {
      const bad = arr.find((v) => !opts.includes(v));
      if (bad) return { ok: false, error: `"${def.label}": opcao invalida "${bad}". Opcoes: ${opts.join(", ")}.` };
    }
    return { ok: true, value: [...new Set(arr)] };
  }

  // text / textarea
  const s = String(raw);
  if (rules.min_length !== undefined && s.trim().length < rules.min_length) {
    return { ok: false, error: `"${def.label}" deve ter ao menos ${rules.min_length} caracteres.` };
  }
  if (rules.max_length !== undefined && s.length > rules.max_length) {
    return { ok: false, error: `"${def.label}" deve ter no maximo ${rules.max_length} caracteres.` };
  }
  if (rules.regex) {
    try {
      if (!new RegExp(rules.regex).test(s)) return { ok: false, error: `"${def.label}" nao confere com o formato esperado.` };
    } catch {
      /* regex invalida na definicao: ignora (nao bloqueia o lead) */
    }
  }
  return { ok: true, value: s.trim() === "" ? undefined : s };
}

/** Valida um objeto de custom_fields contra as definicoes. Retorna valores coeridos + erros por chave. */
export function coerceCustomValues(
  defs: FieldDefLike[],
  values: Record<string, unknown>,
  opts: { requireAll?: boolean } = {},
): { values: Record<string, unknown>; errors: Record<string, string> } {
  const out: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const def of defs) {
    const present = def.key in values;
    if (!present && !opts.requireAll && !def.required) continue;
    const r = validateCustomFieldValue(def, values[def.key]);
    if (!r.ok) errors[def.key] = r.error;
    else if (r.value !== undefined) out[def.key] = r.value;
  }
  return { values: out, errors };
}

/* ------------------------------------------------------------------ parsing */

/** Detecta o delimitador pelas primeiras linhas nao vazias (contagem simples). */
export function detectDelimiter(text: string): Delimiter {
  const candidates: Delimiter[] = [";", ",", "\t", "|"];
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(0, 5);
  let best: Delimiter = ",";
  let bestScore = -1;
  for (const delim of candidates) {
    let score = 0;
    for (const line of lines) score += line.split(delim).length - 1;
    // Desempate prefere ";" (Excel_BR) depois "," — ordem de `candidates`.
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return bestScore > 0 ? best : ",";
}

/** Parser delimitado com aspas (inclui aspas com quebra de linha e "" escapada). */
export function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let cellQuoted = false;
  const pushCell = () => {
    row.push(cellQuoted ? cell : cell.trim());
    cell = "";
    cellQuoted = false;
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
      cellQuoted = true;
      cell = "";
    } else if (ch === delimiter) {
      pushCell();
    } else if (ch === "\n") {
      pushRow();
    } else if (ch === "\r") {
      if (src[i + 1] !== "\n") pushRow();
    } else {
      cell += ch;
    }
  }
  // Ultima linha sem \n final (ignora se o texto termina exatamente num \n).
  if (cell !== "" || row.length > 0 || inQuotes) pushRow();
  return rows;
}

export function parseDelimited(text: string, opts: ParseOptions = {}): ParsedTable {
  const delimiter = opts.delimiter && opts.delimiter !== "auto" ? opts.delimiter : detectDelimiter(text);
  const hasHeader = opts.hasHeader ?? true;
  const headerRow = Math.max(0, opts.headerRow ?? 0);
  const all = parseDelimitedRows(text, delimiter);

  const dataStart = hasHeader ? headerRow + 1 : headerRow;
  let headers: string[];
  if (hasHeader) {
    const raw = all[headerRow] ?? [];
    headers = raw.map((h, i) => h.trim() || `Coluna ${i + 1}`);
  } else {
    const width = all.slice(dataStart).reduce((m, r) => Math.max(m, r.length), 0);
    headers = Array.from({ length: width }, (_, i) => `Coluna ${i + 1}`);
  }

  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  for (let i = dataStart; i < all.length; i++) {
    const cells = all[i];
    if (cells.every((c) => c.trim() === "")) continue;
    // Completa linhas curtas com "" ate a largura dos cabecalhos.
    const padded = cells.length >= headers.length ? cells : [...cells, ...Array(headers.length - cells.length).fill("")];
    rows.push(padded.map(unsanitizeCsvCell));
    rowNumbers.push(i + 1);
  }
  return { headers, rows, rowNumbers, delimiter, hasHeader };
}

/** JSON: array de objetos (ou {data|leads|items: [...]}) -> tabela. */
export function parseJsonTable(input: unknown): ParsedTable {
  const arr = Array.isArray(input)
    ? input
    : Array.isArray((input as Record<string, unknown>)?.data)
      ? ((input as Record<string, unknown>).data as unknown[])
      : Array.isArray((input as Record<string, unknown>)?.leads)
        ? ((input as Record<string, unknown>).leads as unknown[])
        : Array.isArray((input as Record<string, unknown>)?.items)
          ? ((input as Record<string, unknown>).items as unknown[])
          : null;
  if (!arr) throw new Error("JSON invalido: esperado um array de objetos (ou {data|leads|items: [...]}).");

  const headers: string[] = [];
  const seen = new Set<string>();
  const objects: Record<string, unknown>[] = arr.map((v) => (v && typeof v === "object" ? (v as Record<string, unknown>) : { value: v }));
  for (const obj of objects) {
    for (const k of Object.keys(obj)) {
      if (!seen.has(k)) {
        seen.add(k);
        headers.push(k);
      }
    }
  }
  const cellText = (v: unknown): string =>
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return {
    headers: headers.length ? headers : ["value"],
    rows: objects.map((o) => headers.map((h) => cellText(o[h]))),
    rowNumbers: objects.map((_, i) => i + 1),
    delimiter: "json",
    hasHeader: true,
  };
}

/** Celulas vindas de planilha (exceljs): Date/number/boolean/objeto -> string. */
export function spreadsheetCellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.result !== "undefined") return spreadsheetCellText(o.result); // celula-formula exceljs
    if (typeof o.text === "string") return o.text; // hyperlink
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
    return JSON.stringify(v);
  }
  return String(v);
}

/* -------------------------------------------------------- mapeamento wizard */

/** Campos nativos do lead (alvo do mapeamento). external_id/tags viram metadata. */
export const NATIVE_LEAD_FIELDS = [
  { key: "name", label: "Nome *" },
  { key: "email", label: "E-mail" },
  { key: "phone", label: "Telefone" },
  { key: "cpf", label: "CPF" },
  { key: "document", label: "Documento" },
  { key: "status", label: "Etapa" },
  { key: "source", label: "Origem" },
  { key: "score", label: "Score" },
  { key: "assigned_to", label: "Responsavel" },
  { key: "notes", label: "Observacoes" },
] as const;

const HEADER_SYNONYMS: Record<string, string> = {
  nome: "name",
  name: "name",
  full_name: "name",
  nome_completo: "name",
  email: "email",
  e_mail: "email",
  mail: "email",
  telefone: "phone",
  phone: "phone",
  tel: "phone",
  celular: "phone",
  whatsapp: "phone",
  cpf: "cpf",
  documento: "document",
  document: "document",
  rg: "document",
  passaporte: "document",
  etapa: "status",
  status: "status",
  origem: "source",
  source: "source",
  score: "score",
  pontuacao: "score",
  responsavel: "assigned_to",
  assigned_to: "assigned_to",
  owner: "assigned_to",
  observacoes: "notes",
  observacao: "notes",
  notes: "notes",
  obs: "notes",
  tags: "metadata:tags",
  tag: "metadata:tags",
  external_id: "metadata:external_id",
  id_externo: "metadata:external_id",
};

/**
 * Sugere o alvo de cada coluna: "name"|"email"|... (nativo),
 * "custom:<key>", "metadata:<key>" ou "ignore".
 */
export function suggestMapping(
  headers: string[],
  customFields: Pick<FieldDefLike, "key" | "label">[],
): string[] {
  const byKey = new Map(customFields.map((f) => [normalizeHeaderKey(f.key), f.key]));
  const byLabel = new Map(customFields.map((f) => [normalizeHeaderKey(f.label), f.key]));
  const usedCustom = new Set<string>();
  return headers.map((h) => {
    const norm = normalizeHeaderKey(h);
    const native = HEADER_SYNONYMS[norm];
    if (native) return native;
    const custom = byKey.get(norm) ?? byLabel.get(norm);
    if (custom && !usedCustom.has(custom)) {
      usedCustom.add(custom);
      return `custom:${custom}`;
    }
    return "ignore";
  });
}

/**
 * Monta o payload de lead a partir de uma linha + mapeamento coluna->alvo.
 * Retorna null se a linha nao tem nenhum campo util.
 */
export function buildLeadFromRow(
  cells: string[],
  mapping: string[],
): Record<string, unknown> | null {
  const lead: Record<string, unknown> = { metadata: {} };
  const meta = lead.metadata as Record<string, unknown>;
  let useful = false;
  mapping.forEach((target, idx) => {
    const raw = (cells[idx] ?? "").trim();
    if (!target || target === "ignore" || raw === "") return;
    useful = true;
    if (target.startsWith("custom:")) {
      meta[target.slice("custom:".length)] = raw;
    } else if (target === "metadata:tags") {
      meta.tags = normalizeTags(raw);
    } else if (target.startsWith("metadata:")) {
      meta[target.slice("metadata:".length)] = raw;
    } else if (target === "email") {
      lead.email = normalizeEmail(raw);
    } else if (target === "phone") {
      lead.phone = raw;
    } else if (target === "cpf") {
      lead.cpf = onlyDigits(raw) || raw;
    } else if (target === "score") {
      const n = Number(raw.replace(",", "."));
      lead.score = Number.isFinite(n) ? Math.round(n) : raw;
    } else {
      lead[target] = raw;
    }
  });
  if (!useful) return null;
  // Nenhum metadado: nao polui o payload (servidor preenche {}).
  if (Object.keys(meta).length === 0) delete lead.metadata;
  return lead;
}

/* --------------------------------------------------------- dedup (estrategias) */

export type DedupKeyStrategy = "auto" | "email" | "phone" | "cpf" | "document" | "external_id" | "email+phone";
export type DedupAction = "skip" | "update" | "create";

export const DEDUP_KEY_STRATEGIES: DedupKeyStrategy[] = [
  "auto",
  "email",
  "phone",
  "cpf",
  "document",
  "external_id",
  "email+phone",
];

/** Valores de deduplicacao de um lead (normalizados) para a estrategia escolhida. */
export function dedupValues(
  strategy: DedupKeyStrategy,
  lead: { email?: unknown; phone?: unknown; cpf?: unknown; document?: unknown; metadata?: Record<string, unknown> | null },
): { email?: string; phone?: string; cpf?: string; document?: string; externalId?: string } {
  const email = normalizeEmail(lead.email) ?? undefined;
  const phone = normalizePhoneToE164(lead.phone) ?? (lead.phone ? String(lead.phone).trim() : undefined);
  const cpf = lead.cpf ? onlyDigits(String(lead.cpf)) || String(lead.cpf).trim() : undefined;
  const document = lead.document ? String(lead.document).trim() : undefined;
  const ext = lead.metadata?.external_id;
  const externalId = ext !== null && ext !== undefined && String(ext).trim() !== "" ? String(ext).trim() : undefined;
  switch (strategy) {
    case "email":
      return email ? { email } : {};
    case "phone":
      return phone ? { phone } : {};
    case "cpf":
      return cpf ? { cpf } : {};
    case "document":
      return document ? { document } : {};
    case "external_id":
      return externalId ? { externalId } : {};
    case "email+phone":
      return { ...(email ? { email } : {}), ...(phone ? { phone } : {}) };
    case "auto":
    default:
      return {
        ...(cpf ? { cpf } : {}),
        ...(email ? { email } : {}),
        ...(document ? { document } : {}),
      };
  }
}

/* ----------------------------------------------------------- validacao linha */

export interface RowValidation {
  ok: boolean;
  errors: string[];
}

/** Pre-validacao de uma linha mapeada (espelha o servidor; este roda antes de confirmar). */
export function validateLeadRow(
  row: Record<string, unknown>,
  defs: FieldDefLike[] = [],
): RowValidation {
  const errors: string[] = [];
  const name = String(row.name ?? "").trim();
  if (name.length < 2) errors.push("Informe o nome (minimo 2 caracteres).");

  if (row.email !== undefined && row.email !== null && String(row.email).trim() !== "") {
    if (!isValidEmail(row.email)) errors.push(`E-mail invalido: "${String(row.email)}".`);
  }
  if (row.phone !== undefined && row.phone !== null && String(row.phone).trim() !== "") {
    if (!normalizePhoneToE164(row.phone)) errors.push(`Telefone invalido: "${String(row.phone)}" (use DDD ou +55...).`);
  }
  if (row.cpf !== undefined && row.cpf !== null && String(row.cpf).trim() !== "") {
    const d = onlyDigits(String(row.cpf));
    if (d.length !== 11) errors.push(`CPF invalido: "${String(row.cpf)}" (11 digitos).`);
    else if (!isValidCpf(d)) errors.push(`CPF nao confere: "${String(row.cpf)}".`);
  }
  if (row.score !== undefined && row.score !== null && row.score !== "") {
    const n = Number(row.score);
    if (!Number.isFinite(n) || n < 0 || n > 100) errors.push(`Score invalido: "${String(row.score)}" (0-100).`);
  }

  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const { errors: customErrors } = coerceCustomValues(defs, meta, { requireAll: true });
  for (const msg of Object.values(customErrors)) errors.push(msg);

  return { ok: errors.length === 0, errors };
}

/* ------------------------------------------------------------- serializacao */

/** Escapa uma celula CSV respeitando o delimitador (e a protecao anti-injecao). */
export function csvEscape(value: unknown, delimiter: string): string {
  const text = sanitizeCsvCell(value);
  if (text.includes(delimiter) || text.includes('"') || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Matriz (cabecalho + linhas) -> texto delimitado (CSV/TXT/TSV). */
export function serializeDelimited(
  matrix: unknown[][],
  opts: { delimiter?: string; bom?: boolean; eol?: string } = {},
): string {
  const delimiter = opts.delimiter ?? ";";
  const eol = opts.eol ?? "\r\n";
  const body = matrix.map((row) => row.map((c) => csvEscape(c, delimiter)).join(delimiter)).join(eol);
  return `${opts.bom ? "﻿" : ""}${body}${body ? eol : ""}`;
}

/** Matriz -> JSON (array de objetos pelo cabecalho). */
export function serializeJson(matrix: unknown[][], opts: { indent?: number } = {}): string {
  const [head, ...rows] = matrix;
  const headers = (head ?? []).map(String);
  const objs = rows.map((row) => {
    const o: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      const v = row[i];
      o[h] = v === null || v === undefined ? "" : v;
    });
    return o;
  });
  return JSON.stringify(objs, null, opts.indent ?? 2);
}

/** Valor de metadata/campo para celula: arrays viram lista, objetos JSON. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((v) => String(v)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "sim" : "nao";
  return String(value);
}

/* ------------------------------------------------- envio em chunks (Vercel) */

/** Alvo de bytes por request de envio (limite da Vercel: ~4,5 MB/corpo). */
export const IMPORT_CHUNK_BYTES = 1_400_000;

/**
 * Fatia linhas mapeadas em chunks cujo JSON fica abaixo de maxBytes (sempre
 * >=1 linha por chunk). A Vercel limita o corpo de serverless functions a
 * ~4,5 MB: o wizard manda o primeiro chunk na criacao do job (POST /api/imports)
 * e os demais em POST /api/imports/:id/rows — imports de qualquer tamanho
 * funcionam sem estourar o limite da plataforma.
 */
export function chunkRowsByBytes(
  rows: Array<Record<string, unknown>>,
  maxBytes: number,
): Array<Array<Record<string, unknown>>> {
  const chunks: Array<Array<Record<string, unknown>>> = [];
  let current: Array<Record<string, unknown>> = [];
  let size = 2;
  for (const row of rows) {
    const rowSize = JSON.stringify(row).length + 1;
    if (current.length > 0 && size + rowSize > maxBytes) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    current.push(row);
    size += rowSize;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
