/**
 * Servicos de I/O de leads (servidor): jobs de importacao/exportacao em
 * chunks retomaveis, exportacao auditada com rate limit e webhooks de
 * integracao (ManyChat/Zapier/Make/Typeform/Google Forms/custom).
 *
 * Async sem fila externa: o cliente chama ".../dispatch" em loop (padrao das
 * campanhas) e faz polling do status entre chunks de 500. O progresso e
 * persistido a cada chunk (processed_rows), entao o job e retomavel.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { and, asc, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db } from "@/db/client";
import {
  leads,
  leadExports,
  leadImports,
  leadWebhookDeliveries,
  leadWebhookMappings,
  type Lead,
  type LeadExportRow,
  type LeadImportRow,
  type LeadWebhookMappingRow,
} from "@/db/schema";
import { AppError, conflict, notFound, unprocessable } from "./errors";
import { assertCustomValues, listEffectiveLeadFields } from "./lead-fields";
import {
  cellText,
  normalizeTags,
  serializeDelimited,
  serializeJson,
  type DedupAction,
  type DedupKeyStrategy,
} from "./leads-io";
import {
  autoScore,
  findDuplicate,
  findLeadByDedup,
  getCompany,
  getNiche,
  listCompanies,
  listLeads,
  listNiches,
  updateLead,
  upsertLead,
  type LeadListParams,
} from "./services";
import { leadCreateSchema, type LeadCreateInput } from "./validators";

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const IMPORT_MAX_ROWS = () => envInt("LEAD_IMPORT_MAX_ROWS", 100_000);
export const EXPORT_SYNC_THRESHOLD = () => envInt("LEAD_EXPORT_SYNC_THRESHOLD", 10_000);
export const EXPORT_RATE_LIMIT_PER_HOUR = () => envInt("LEAD_EXPORT_RATE_LIMIT_PER_HOUR", 10);
const CHUNK = 500;
const MAX_STORED_ERRORS = 2000;

function importErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string }[] }).issues;
    return issues.map((i) => i.message).join(" ");
  }
  if (err instanceof AppError) return err.message;
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  if (code === "23505") return "Duplicado: viola a unicidade de CPF/e-mail/documento na empresa.";
  console.error("[import-row]", err);
  return "Erro nao tratado ao processar a linha.";
}

/* ------------------------------------------------------------------ import */

export interface CreateImportInput {
  companyId: string;
  nicheId: string;
  actor: string;
  format: string;
  filename?: string | null;
  fileHash?: string | null;
  mapping?: Record<string, unknown>;
  dedupKey: DedupKeyStrategy;
  dedupAction: DedupAction;
  /** Linhas mapeadas; cada uma pode trazer `_row` (linha original no arquivo). */
  rows: Record<string, unknown>[];
}

export function importJobToApi(job: LeadImportRow) {
  return {
    id: job.id,
    company_id: job.companyId,
    niche_id: job.nicheId,
    actor: job.actor,
    format: job.format,
    filename: job.filename,
    file_hash: job.fileHash,
    status: job.status,
    dedup_key: job.dedupKey,
    dedup_action: job.dedupAction,
    mapping: job.mapping ?? {},
    total_rows: job.totalRows,
    processed_rows: job.processedRows,
    created: job.createdCount,
    updated: job.updatedCount,
    skipped: job.skippedCount,
    errors_count: job.errorCount,
    errors: job.errors ?? [],
    progress: job.totalRows > 0 ? Math.round((job.processedRows / job.totalRows) * 100) : 100,
    started_at: job.startedAt,
    finished_at: job.finishedAt,
    created_at: job.createdAt,
  };
}

export async function createLeadImport(input: CreateImportInput): Promise<LeadImportRow> {
  if (!Array.isArray(input.rows) || input.rows.length === 0) {
    throw unprocessable("Nenhuma linha para importar.");
  }
  if (input.rows.length > IMPORT_MAX_ROWS()) {
    throw unprocessable(`Limite excedido: maximo ${IMPORT_MAX_ROWS()} linhas por importacao.`);
  }
  const [job] = await db
    .insert(leadImports)
    .values({
      companyId: input.companyId,
      nicheId: input.nicheId,
      actor: input.actor,
      format: input.format,
      filename: input.filename ?? null,
      fileHash: input.fileHash ?? null,
      status: "queued",
      dedupKey: input.dedupKey,
      dedupAction: input.dedupAction,
      mapping: input.mapping ?? {},
      rows: input.rows,
      totalRows: input.rows.length,
    })
    .returning();
  return job;
}

export async function getLeadImport(id: string): Promise<LeadImportRow> {
  const rows = await db.select().from(leadImports).where(eq(leadImports.id, id)).limit(1);
  if (!rows[0]) throw notFound("Importacao");
  return rows[0];
}

/**
 * Anexa linhas a um job já criado (envio em chunks). Necessário na Vercel:
 * serverless functions limitam o corpo a ~4,5 MB, então o wizard envia o
 * primeiro chunk na criação e os demais aqui, mantendo cada request pequeno.
 * Só aceita anexo em jobs não finalizados; o total respeita IMPORT_MAX_ROWS.
 * O processamento (dispatch) lê o job a cada chunk, então anexas durante o
 * processamento também são absorvidas com segurança.
 */
export async function appendLeadImportRows(
  id: string,
  rows: Record<string, unknown>[],
): Promise<LeadImportRow> {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw unprocessable("Nenhuma linha para adicionar.");
  }
  const job = await getLeadImport(id);
  if (job.status === "completed" || job.status === "failed") {
    throw unprocessable(`Importacao ja finalizada (status ${job.status}).`);
  }
  const current = job.rows ?? [];
  const total = current.length + rows.length;
  if (total > IMPORT_MAX_ROWS()) {
    throw unprocessable(`Limite excedido: maximo ${IMPORT_MAX_ROWS()} linhas por importacao.`);
  }
  const [updated] = await db
    .update(leadImports)
    .set({ rows: [...current, ...rows], totalRows: total, updatedAt: new Date() })
    .where(eq(leadImports.id, id))
    .returning();
  return updated;
}

export async function listLeadImports(companyId?: string, limit = 20): Promise<LeadImportRow[]> {
  return db
    .select()
    .from(leadImports)
    .where(companyId ? eq(leadImports.companyId, companyId) : undefined)
    .orderBy(desc(leadImports.createdAt))
    .limit(limit);
}

/** Insere direto (usado quando a acao e "criar duplicado" e ja ha match). */
async function insertLeadDirect(input: LeadCreateInput, actor: string): Promise<Lead> {
  const company = await getCompany(input.company_id);
  const niche = await getNiche(input.niche_id);
  const stages = niche.stages?.length ? niche.stages : [];
  if (input.status && stages.length > 0 && !stages.some((s) => s.key === input.status)) {
    throw unprocessable(`Etapa "${input.status}" nao existe no funil do nicho ${niche.name}.`);
  }
  const incoming: Record<string, unknown> = { ...(input.metadata ?? {}) };
  if ("tags" in incoming) incoming.tags = normalizeTags(incoming.tags);
  const coerced = await assertCustomValues({
    nicheId: niche.id,
    companyId: company.id,
    values: incoming,
    mode: "create",
  });
  const metadata = { ...incoming, ...coerced };
  const [lead] = await db
    .insert(leads)
    .values({
      companyId: company.id,
      nicheId: niche.id,
      name: input.name,
      document: input.document ?? null,
      cpf: input.cpf ?? null,
      email: input.email ?? null,
      phone: input.phone ?? null,
      status: input.status ?? stages[0]?.key ?? "novo",
      source: input.source ?? actor,
      score: input.score ?? autoScore(input),
      assignedTo: input.assigned_to ?? null,
      notes: input.notes ?? null,
      metadata,
    })
    .returning();
  return lead;
}

async function processImportRow(
  job: LeadImportRow,
  rawRow: Record<string, unknown>,
): Promise<"created" | "updated" | "skipped"> {
  const { _row: _ignored, ...row } = rawRow;
  void _ignored;
  const parsed = leadCreateSchema.parse({
    ...row,
    company_id: job.companyId,
    niche_id: job.nicheId,
    source: (row.source as string | undefined) ?? `import:${job.format}`,
  });

  const strategy = job.dedupKey as DedupKeyStrategy;
  const matched =
    strategy === "auto"
      ? await findDuplicate(job.companyId, {
          cpf: parsed.cpf ?? null,
          email: parsed.email ?? null,
          document: parsed.document ?? null,
        })
      : await findLeadByDedup(job.companyId, strategy, parsed);

  if (matched) {
    if (job.dedupAction === "skip") return "skipped";
    if (job.dedupAction === "create") {
      await insertLeadDirect(parsed, `import:${job.format}`);
      return "created";
    }
    // update
    if (strategy === "auto") {
      const r = await upsertLead(parsed, `import:${job.format}`);
      return r.action;
    }
    await updateLead(matched.id, parsed, `import:${job.format}`);
    return "updated";
  }

  const r = await upsertLead(parsed, `import:${job.format}`);
  return r.action;
}

/** Processa o proximo chunk (ate `limit`, max 1000) do job. Retomavel/idempotente por sequencia. */
export async function processLeadImportChunk(
  id: string,
  limit = CHUNK,
): Promise<LeadImportRow> {
  const job = await getLeadImport(id);
  if (job.status === "completed" || job.status === "failed") return job;

  const take = Math.min(1000, Math.max(1, limit));
  const rows = job.rows ?? [];
  const start = job.processedRows;
  const slice = rows.slice(start, start + take);

  let created = job.createdCount;
  let updated = job.updatedCount;
  let skipped = job.skippedCount;
  const errors = [...(job.errors ?? [])];

  for (let i = 0; i < slice.length; i++) {
    const raw = slice[i];
    const rowNumber = typeof raw._row === "number" ? raw._row : start + i + 1;
    try {
      const outcome = await processImportRow(job, raw);
      if (outcome === "created") created++;
      else if (outcome === "updated") updated++;
      else skipped++;
    } catch (err) {
      if (errors.length < MAX_STORED_ERRORS) {
        errors.push({ row: rowNumber, message: importErrorMessage(err) });
      }
    }
  }

  const processed = start + slice.length;
  const done = processed >= rows.length;
  const [updatedJob] = await db
    .update(leadImports)
    .set({
      status: done ? "completed" : "running",
      processedRows: processed,
      createdCount: created,
      updatedCount: updated,
      skippedCount: skipped,
      errorCount: job.errorCount + (slice.length - ((created - job.createdCount) + (updated - job.updatedCount) + (skipped - job.skippedCount))),
      errors,
      startedAt: job.startedAt ?? new Date(),
      finishedAt: done ? new Date() : job.finishedAt,
      updatedAt: new Date(),
    })
    .where(eq(leadImports.id, id))
    .returning();
  return updatedJob;
}

/* ------------------------------------------------------------------ export */

export interface ExportColumnDef {
  key: string;
  label: string;
  get: (lead: Lead, ctx: { companyName: string; nicheName: string }) => unknown;
}

/** Colunas nativas exportaveis (key estavel usada na selecao da UI/API). */
export const NATIVE_EXPORT_COLUMNS: ExportColumnDef[] = [
  { key: "id", label: "ID", get: (l) => l.id },
  { key: "name", label: "Nome", get: (l) => l.name },
  { key: "email", label: "E-mail", get: (l) => l.email ?? "" },
  { key: "phone", label: "Telefone", get: (l) => l.phone ?? "" },
  { key: "cpf", label: "CPF", get: (l) => l.cpf ?? "" },
  { key: "document", label: "Documento", get: (l) => l.document ?? "" },
  { key: "company", label: "Empresa", get: (_l, c) => c.companyName },
  { key: "niche", label: "Nicho", get: (_l, c) => c.nicheName },
  { key: "status", label: "Etapa", get: (l) => l.status },
  { key: "source", label: "Origem", get: (l) => l.source },
  { key: "score", label: "Score", get: (l) => l.score },
  { key: "assigned_to", label: "Responsavel", get: (l) => l.assignedTo ?? "" },
  { key: "notes", label: "Observacoes", get: (l) => l.notes ?? "" },
  { key: "tags", label: "Tags", get: (l) => cellText((l.metadata ?? {}).tags) },
  { key: "follow_up_at", label: "Follow-up", get: (l) => cellText((l.metadata ?? {}).follow_up_at) },
  { key: "created_at", label: "Criado em", get: (l) => l.createdAt.toISOString() },
  { key: "updated_at", label: "Atualizado em", get: (l) => l.updatedAt.toISOString() },
];

export type ExportFormat = "csv" | "xlsx" | "json" | "txt" | "tsv";

export function normalizeExportFormat(v: string | undefined | null): ExportFormat {
  const f = (v ?? "csv").toLowerCase();
  if (f === "xlsx" || f === "json" || f === "txt" || f === "tsv") return f;
  return "csv";
}

/** Normaliza a chave pedida: "email" | "cf:vip_tier" | "custom_fields.vip_tier". */
export function parseExportColumnKey(raw: string): { kind: "native" | "custom"; key: string } {
  const trimmed = raw.trim();
  if (trimmed.startsWith("cf:")) return { kind: "custom", key: trimmed.slice(3) };
  if (trimmed.startsWith("custom_fields.")) return { kind: "custom", key: trimmed.slice("custom_fields.".length) };
  if (trimmed.startsWith("custom:")) return { kind: "custom", key: trimmed.slice("custom:".length) };
  return { kind: "native", key: trimmed };
}

/**
 * Colunas efetivas da exportacao. Sem `requested`: todas as nativas +
 * campos dinamicos (ativos; inativos so com includeInactive).
 */
export async function buildExportColumns(params: {
  nicheId?: string | null;
  companyId?: string | null;
  includeInactive?: boolean;
  requested?: string[];
}): Promise<ExportColumnDef[]> {
  const nativeByKey = new Map(NATIVE_EXPORT_COLUMNS.map((c) => [c.key, c]));

  let customDefs = params.nicheId
    ? await listEffectiveLeadFields(params.nicheId, params.companyId ?? null, {
        includeInactive: params.includeInactive ?? false,
      })
    : [];
  if (!params.nicheId) {
    // Sem nicho definido: uniao dos campos de todos os nichos ativos.
    const allNiches = await listNiches();
    const seen = new Set<string>();
    for (const n of allNiches) {
      for (const d of await listEffectiveLeadFields(n.id, params.companyId ?? null, {
        includeInactive: params.includeInactive ?? false,
      })) {
        if (!seen.has(d.key)) {
          seen.add(d.key);
          customDefs.push(d);
        }
      }
    }
  }
  const customByKey = new Map(
    customDefs.map((d) => [
      d.key,
      {
        key: `cf:${d.key}`,
        label: d.label,
        get: (l: Lead) => cellText((l.metadata ?? {})[d.key]),
      } satisfies ExportColumnDef,
    ]),
  );

  if (!params.requested || params.requested.length === 0) {
    return [...NATIVE_EXPORT_COLUMNS, ...customByKey.values()];
  }
  const out: ExportColumnDef[] = [];
  const used = new Set<string>();
  for (const rawKey of params.requested) {
    const { kind, key } = parseExportColumnKey(rawKey);
    const col = kind === "native" ? nativeByKey.get(key) : customByKey.get(key);
    const id = col ? `${kind}:${key}` : `missing:${rawKey}`;
    if (col && !used.has(id)) {
      used.add(id);
      out.push(col);
    }
  }
  return out;
}

function timestampStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

export interface GeneratedExport {
  content: string;
  contentType: string;
  filename: string;
  rowCount: number;
}

export async function generateExportContent(params: {
  filters: LeadListParams;
  columns: ExportColumnDef[];
  format: ExportFormat;
  delimiter?: string;
}): Promise<GeneratedExport> {
  const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
  const companyName = new Map(companyRows.map(({ company }) => [company.id, company.name]));
  const companySlug = new Map(companyRows.map(({ company }) => [company.id, company.slug]));
  const nicheName = new Map(nicheRows.map((n) => [n.id, n.name]));

  const matrix: unknown[][] = [params.columns.map((c) => c.label)];
  let page = 1;
  let rowCount = 0;
  for (;;) {
    const result = await listLeads({ ...params.filters, page, limit: 1000 });
    for (const lead of result.items) {
      const ctx = {
        companyName: companyName.get(lead.companyId) ?? "",
        nicheName: nicheName.get(lead.nicheId) ?? "",
      };
      matrix.push(params.columns.map((c) => c.get(lead, ctx)));
      rowCount++;
    }
    if (result.items.length === 0 || page >= result.pages) break;
    page++;
  }

  const tenant = params.filters.company_id
    ? (companySlug.get(params.filters.company_id) ?? "empresa")
    : "todos";
  const base = `leads_${tenant}_${timestampStamp()}`;

  if (params.format === "json") {
    return {
      content: serializeJson(matrix),
      contentType: "application/json; charset=utf-8",
      filename: `${base}.json`,
      rowCount,
    };
  }
  if (params.format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Leads");
    ws.addRow(params.columns.map((c) => c.label));
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
    for (const row of matrix.slice(1)) ws.addRow(row.map((v) => (typeof v === "string" ? v : v ?? "")));
    const colLetter = (n: number) => {
      let s = "";
      let x = n;
      while (x > 0) {
        const r = (x - 1) % 26;
        s = String.fromCharCode(65 + r) + s;
        x = Math.floor((x - 1) / 26);
      }
      return s || "A";
    };
    ws.autoFilter = { from: "A1", to: `${colLetter(params.columns.length)}1` };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    const buffer = await wb.xlsx.writeBuffer();
    return {
      content: Buffer.from(buffer).toString("base64"),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${base}.xlsx`,
      rowCount,
    };
  }

  const delimiter =
    params.delimiter ?? (params.format === "csv" ? ";" : params.format === "tsv" ? "\t" : "|");
  return {
    content: serializeDelimited(matrix, { delimiter, bom: params.format === "csv" }),
    contentType: params.format === "csv" ? "text/csv; charset=utf-8" : "text/plain; charset=utf-8",
    filename: `${base}.${params.format === "tsv" ? "tsv" : params.format}`,
    rowCount,
  };
}

export function exportJobToApi(job: LeadExportRow, includeContent = false) {
  return {
    id: job.id,
    company_id: job.companyId,
    niche_id: job.nicheId,
    actor: job.actor,
    format: job.format,
    filters: job.filters ?? {},
    columns: job.columns ?? [],
    include_inactive: job.includeInactive,
    status: job.status,
    row_count: job.rowCount,
    filename: job.filename,
    content_type: job.contentType,
    expires_at: job.expiresAt,
    created_at: job.createdAt,
    download_url: job.status === "ready" ? `/api/export/${job.id}` : null,
    ...(includeContent ? { content: job.content } : {}),
  };
}

export async function getLeadExport(id: string): Promise<LeadExportRow> {
  const rows = await db.select().from(leadExports).where(eq(leadExports.id, id)).limit(1);
  if (!rows[0]) throw notFound("Exportacao");
  return rows[0];
}

async function assertExportRateLimit(actor: string) {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  const [row] = await db
    .select({ value: count() })
    .from(leadExports)
    .where(and(eq(leadExports.actor, actor), gte(leadExports.createdAt, since)));
  if ((row?.value ?? 0) >= EXPORT_RATE_LIMIT_PER_HOUR()) {
    throw new AppError(
      429,
      "rate_limited",
      `Limite de ${EXPORT_RATE_LIMIT_PER_HOUR()} exportacoes por hora atingido. Tente novamente mais tarde.`,
    );
  }
}

export async function createLeadExportJob(params: {
  actor: string;
  filters: LeadListParams;
  requestedColumns?: string[];
  includeInactive?: boolean;
  format: ExportFormat;
  delimiter?: string;
}): Promise<{ job: LeadExportRow; processed: boolean }> {
  await assertExportRateLimit(params.actor);
  const columns = await buildExportColumns({
    nicheId: params.filters.niche_id ?? null,
    companyId: params.filters.company_id ?? null,
    includeInactive: params.includeInactive ?? false,
    requested: params.requestedColumns,
  });
  if (columns.length === 0) throw unprocessable("Selecione ao menos uma coluna para exportar.");

  const [job] = await db
    .insert(leadExports)
    .values({
      companyId: params.filters.company_id ?? null,
      nicheId: params.filters.niche_id ?? null,
      actor: params.actor,
      format: params.format,
      filters: { ...(params.filters as Record<string, unknown>), ...(params.delimiter ? { delimiter: params.delimiter } : {}) },
      columns: columns.map((c) => c.key),
      includeInactive: params.includeInactive ?? false,
      status: "queued",
    })
    .returning();

  // Pequeno: gera na hora (sincrono). Grande: fica queued p/ dispatch.
  const { total } = await listLeads({ ...params.filters, page: 1, limit: 1 });
  if (total <= EXPORT_SYNC_THRESHOLD()) {
    const processed = await processLeadExportJob(job.id);
    return { job: processed, processed: true };
  }
  return { job, processed: false };
}

export async function processLeadExportJob(id: string): Promise<LeadExportRow> {
  const job = await getLeadExport(id);
  if (job.status === "ready") return job;

  const filters = { ...(job.filters ?? {}) } as LeadListParams & { delimiter?: string };
  const delimiter = typeof filters.delimiter === "string" ? filters.delimiter : undefined;
  delete filters.delimiter;
  const format = normalizeExportFormat(job.format);

  try {
    const columns = await buildExportColumns({
      nicheId: filters.niche_id ?? job.nicheId ?? null,
      companyId: filters.company_id ?? job.companyId ?? null,
      includeInactive: job.includeInactive,
      requested: job.columns ?? [],
    });
    const generated = await generateExportContent({ filters, columns, format, delimiter });
    const [updated] = await db
      .update(leadExports)
      .set({
        status: "ready",
        rowCount: generated.rowCount,
        filename: generated.filename,
        contentType: generated.contentType,
        content: generated.content,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        updatedAt: new Date(),
      })
      .where(eq(leadExports.id, id))
      .returning();
    return updated;
  } catch (err) {
    await db
      .update(leadExports)
      .set({ status: "failed", updatedAt: new Date() })
      .where(eq(leadExports.id, id));
    throw err;
  }
}

export function assertExportDownloadable(job: LeadExportRow) {
  if (job.status === "queued") throw conflict("Exportacao ainda em processamento.");
  if (job.status === "failed") throw conflict("Exportacao falhou. Gere uma nova.");
  if (job.expiresAt && job.expiresAt.getTime() < Date.now()) {
    throw new AppError(410, "gone", "Link de download expirado (validade de 24h). Gere uma nova exportacao.");
  }
  if (!job.content) throw conflict("Arquivo nao disponivel.");
}

/* ----------------------------------------------------------------- webhook */

export function hashWebhookSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function verifyWebhookSecret(presented: string | null, secretHash: string): boolean {
  if (!presented) return false;
  const a = createHash("sha256").update(presented).digest();
  const b = Buffer.from(secretHash, "hex");
  if (b.length !== a.length) return false;
  return timingSafeEqual(a, b);
}

/** Mapeamento padrao estilo ManyChat (path -> campo). */
export const DEFAULT_WEBHOOK_MAPPING: Record<string, string> = {
  name: "first_name",
  email: "email",
  phone: "phone",
  "metadata:tags": "tags",
};

export async function upsertWebhookMapping(params: {
  provider: string;
  companyId: string;
  nicheId: string;
  secret?: string;
  mapping: Record<string, string>;
  actor: string;
}): Promise<LeadWebhookMappingRow> {
  params = { ...params, provider: params.provider.trim().toLowerCase() };
  const existing = await db
    .select()
    .from(leadWebhookMappings)
    .where(
      and(
        eq(leadWebhookMappings.provider, params.provider),
        eq(leadWebhookMappings.companyId, params.companyId),
        eq(leadWebhookMappings.nicheId, params.nicheId),
      ),
    )
    .limit(1);
  if (existing[0]) {
    const [row] = await db
      .update(leadWebhookMappings)
      .set({
        isActive: true,
        ...(params.secret ? { secretHash: hashWebhookSecret(params.secret) } : {}),
        mapping: params.mapping,
        updatedAt: new Date(),
      })
      .where(eq(leadWebhookMappings.id, existing[0].id))
      .returning();
    return row;
  }
  if (!params.secret) throw unprocessable("Informe o segredo do webhook para criar o mapeamento.");
  const [row] = await db
    .insert(leadWebhookMappings)
    .values({
      provider: params.provider,
      companyId: params.companyId,
      nicheId: params.nicheId,
      secretHash: hashWebhookSecret(params.secret),
      mapping: params.mapping,
      isActive: true,
      createdBy: params.actor,
    })
    .returning();
  return row;
}

export async function listWebhookMappings() {
  return db.select().from(leadWebhookMappings).orderBy(asc(leadWebhookMappings.provider), asc(leadWebhookMappings.createdAt));
}

/** Le "a.b.0.c" num objeto (indices numericos viram posicao de array). */
export function getByJsonPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const i = Number(seg);
      cur = Number.isInteger(i) ? cur[i] : undefined;
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

/**
 * Aplica o mapeamento (JSON path -> campo) ao payload.
 * Alvos: campo nativo ("email"), "custom:<key>", "metadata:<key>".
 * ManyChat: desembrulha payload.user e combina first_name+last_name em name.
 */
export function mapWebhookPayload(
  payload: Record<string, unknown>,
  mapping: Record<string, string>,
): Record<string, unknown> {
  const root: Record<string, unknown> =
    payload.user && typeof payload.user === "object" && !Array.isArray(payload.user)
      ? (payload.user as Record<string, unknown>)
      : payload;

  const lead: Record<string, unknown> = { metadata: {} };
  const meta = lead.metadata as Record<string, unknown>;
  for (const [target, path] of Object.entries(mapping)) {
    // Tenta no objeto desembrulhado e no payload bruto (ex.: "user.email").
    let value = getByJsonPath(root, path);
    if (value === undefined) value = getByJsonPath(payload, path);
    if (value === undefined || value === null || value === "") continue;
    if (target.startsWith("custom:")) meta[target.slice("custom:".length)] = value;
    else if (target.startsWith("metadata:")) meta[target.slice("metadata:".length)] = value;
    else lead[target] = value;
  }
  if (!lead.name) {
    const first = getByJsonPath(root, "first_name") ?? getByJsonPath(payload, "first_name");
    const last = getByJsonPath(root, "last_name") ?? getByJsonPath(payload, "last_name");
    const combined = [first, last].filter((v) => typeof v === "string" && v.trim() !== "").join(" ");
    if (combined) lead.name = combined;
  }
  if (Array.isArray(meta.tags) || typeof meta.tags === "string") meta.tags = normalizeTags(meta.tags);
  if (Object.keys(meta).length === 0) delete lead.metadata;
  return lead;
}

async function deliverWebhook(
  mapping: LeadWebhookMappingRow,
  payload: Record<string, unknown>,
): Promise<{ lead: Lead; action: "created" | "updated" }> {
  const mapped = mapWebhookPayload(payload, mapping.mapping ?? {});
  const input = leadCreateSchema.parse({
    ...mapped,
    company_id: mapping.companyId,
    niche_id: mapping.nicheId,
    source: `webhook:${mapping.provider}`,
  });
  return upsertLead(input, `webhook:${mapping.provider}`);
}

/**
 * Recebe um webhook: o segredo identifica o mapeamento (provider+empresa+nicho).
 * Toda entrega e registrada em lead_webhook_deliveries (DLQ p/ retry).
 */
export async function processWebhook(params: {
  provider: string;
  presentedSecret: string | null;
  payload: Record<string, unknown>;
}): Promise<{ leadId: string; action: string; deliveryId: string }> {
  params = { ...params, provider: params.provider.trim().toLowerCase() };
  const candidates = await db
    .select()
    .from(leadWebhookMappings)
    .where(and(eq(leadWebhookMappings.provider, params.provider), eq(leadWebhookMappings.isActive, true)));
  const mapping = candidates.find((m) => verifyWebhookSecret(params.presentedSecret, m.secretHash));
  if (!mapping) {
    throw new AppError(401, "unauthorized", "Segredo do webhook invalido ou provider nao configurado.");
  }

  const [delivery] = await db
    .insert(leadWebhookDeliveries)
    .values({
      mappingId: mapping.id,
      provider: params.provider,
      companyId: mapping.companyId,
      nicheId: mapping.nicheId,
      payload: params.payload,
      status: "received",
    })
    .returning();

  try {
    const { lead, action } = await deliverWebhook(mapping, params.payload);
    await db
      .update(leadWebhookDeliveries)
      .set({ status: "processed", leadId: lead.id, updatedAt: new Date() })
      .where(eq(leadWebhookDeliveries.id, delivery.id));
    return { leadId: lead.id, action, deliveryId: delivery.id };
  } catch (err) {
    await db
      .update(leadWebhookDeliveries)
      .set({ status: "failed", error: importErrorMessage(err), updatedAt: new Date() })
      .where(eq(leadWebhookDeliveries.id, delivery.id));
    if (err instanceof AppError) throw err;
    throw unprocessable(importErrorMessage(err));
  }
}

/** Reprocessa entregas falhas (ate 3 tentativas). Retorna quantas foram processadas. */
export async function retryFailedWebhookDeliveries(
  limit = 20,
  companyId?: string | null,
  provider?: string,
): Promise<number> {
  provider = provider?.trim().toLowerCase();
  const rows = await db
    .select()
    .from(leadWebhookDeliveries)
    .where(
      and(
        eq(leadWebhookDeliveries.status, "failed"),
        lt(leadWebhookDeliveries.attempts, 3),
        companyId ? eq(leadWebhookDeliveries.companyId, companyId) : undefined,
        provider ? eq(leadWebhookDeliveries.provider, provider) : undefined,
      ),
    )
    .orderBy(asc(leadWebhookDeliveries.createdAt))
    .limit(Math.min(200, Math.max(1, limit)));

  let processed = 0;
  for (const delivery of rows) {
    if (!delivery.mappingId) continue;
    const [mapping] = await db
      .select()
      .from(leadWebhookMappings)
      .where(eq(leadWebhookMappings.id, delivery.mappingId))
      .limit(1);
    if (!mapping || !mapping.isActive) continue;
    try {
      const { lead } = await deliverWebhook(mapping, delivery.payload ?? {});
      await db
        .update(leadWebhookDeliveries)
        .set({
          status: "processed",
          leadId: lead.id,
          error: null,
          attempts: delivery.attempts + 1,
          updatedAt: new Date(),
        })
        .where(eq(leadWebhookDeliveries.id, delivery.id));
      processed++;
    } catch (err) {
      await db
        .update(leadWebhookDeliveries)
        .set({
          error: importErrorMessage(err),
          attempts: delivery.attempts + 1,
          updatedAt: new Date(),
        })
        .where(eq(leadWebhookDeliveries.id, delivery.id));
    }
  }
  return processed;
}

/** Remove conteudo de exportacoes expiradas (chamar via cron/dispatch se quiser). */
export async function purgeExpiredExports(): Promise<number> {
  const rows = await db
    .update(leadExports)
    .set({ content: null, updatedAt: new Date() })
    .where(and(eq(leadExports.status, "ready"), lt(leadExports.expiresAt, new Date()), sql`${leadExports.content} IS NOT NULL`))
    .returning({ id: leadExports.id });
  return rows.length;
}

