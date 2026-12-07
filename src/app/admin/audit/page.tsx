import Link from "next/link";
import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import {
  AlertTriangle,
  ChevronDown,
  Download,
  Link2Off,
  ScrollText,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import {
  CheckboxInput,
  DateInput,
  NumberInput,
  SelectInput,
  TextInput,
} from "@/components/form-fields";
import { Pagination, type PaginationParams } from "@/components/pagination";
import { db } from "@/db/client";
import { companies, LOG_LEVELS } from "@/db/schema";
import { getCurrentUser } from "@/lib/current-user";
import { formatDate } from "@/lib/format";
import {
  AUDIT_CATEGORY_LABELS,
  LOG_LEVEL_LABELS,
  categoryLabel,
  shortHash,
} from "@/lib/audit/domain";
import { scopeCompanyIdForUser } from "@/lib/audit/context";
import {
  getAuditStats,
  getEffectiveSettings,
  listAppLogs,
  listAuditEvents,
  type AppLogApi,
  type AuditEventApi,
} from "@/lib/audit/store";
import { appLogListQuerySchema, auditEventListQuerySchema } from "@/lib/audit/validators";
import { purgeAuditAction, updateAuditSettingsAction } from "./actions";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/** `to=AAAA-MM-DD` (formulário) cobre o dia inteiro. */
function normalizeParams(sp: SearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const value = first(v);
    if (value !== undefined) out[k] = value;
  }
  if (out.limit === undefined && out.per_page !== undefined) out.limit = out.per_page;
  if (out.company_id === "__platform__") out.company_id = "";
  if (out.to && /^\d{4}-\d{2}-\d{2}$/.test(out.to)) out.to = `${out.to}T23:59:59.999`;
  if (out.from && /^\d{4}-\d{2}-\d{2}$/.test(out.from)) out.from = `${out.from}T00:00:00.000`;
  return out;
}

function paginationParams(sp: SearchParams): PaginationParams {
  const params: PaginationParams = {};
  for (const [k, v] of Object.entries(sp)) {
    if (["page", "per_page"].includes(k)) continue;
    const value = first(v);
    if (value) params[k] = value;
  }
  return params;
}

const LEVEL_BADGE: Record<string, string> = {
  debug: "bg-zinc-800 text-zinc-300",
  info: "bg-sky-400/15 text-sky-300",
  warn: "bg-amber-400/15 text-amber-300",
  error: "bg-red-400/15 text-red-300",
  fatal: "bg-red-500/25 text-red-200",
};

function JsonPre({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-zinc-500">—</span>;
  return (
    <pre className="scroll-thin max-h-72 overflow-auto rounded-lg border border-zinc-800 bg-[#04060b] p-3 text-[11px] leading-relaxed text-zinc-200">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function EventDetail({ event }: { event: AuditEventApi }) {
  return (
    <div className="w-[min(640px,80vw)] space-y-3">
      {event.changes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-300">Alterações (antes → depois)</p>
          <div className="overflow-hidden rounded-lg border border-zinc-800">
            <table className="w-full text-left text-[11px]">
              <tbody className="divide-y divide-zinc-800">
                {event.changes.map((c) => (
                  <tr key={c.field}>
                    <td className="px-2 py-1.5 font-mono text-zinc-400">{c.field}</td>
                    <td className="max-w-[180px] truncate px-2 py-1.5 text-red-300/90" title={JSON.stringify(c.before)}>
                      {JSON.stringify(c.before)}
                    </td>
                    <td className="px-1 py-1.5 text-zinc-600">→</td>
                    <td className="max-w-[180px] truncate px-2 py-1.5 text-emerald-300/90" title={JSON.stringify(c.after)}>
                      {JSON.stringify(c.after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {(Object.keys(event.detail).length > 0 || event.before || event.after) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {event.before && (
            <div>
              <p className="mb-1 text-xs font-semibold text-zinc-300">Antes</p>
              <JsonPre value={event.before} />
            </div>
          )}
          {event.after && (
            <div>
              <p className="mb-1 text-xs font-semibold text-zinc-300">Depois</p>
              <JsonPre value={event.after} />
            </div>
          )}
          {Object.keys(event.detail).length > 0 && (
            <div className="sm:col-span-2">
              <p className="mb-1 text-xs font-semibold text-zinc-300">Detalhes</p>
              <JsonPre value={event.detail} />
            </div>
          )}
        </div>
      )}
      <p className="text-[11px] text-zinc-500">
        <span className="font-mono break-all">
          hash {shortHash(event.hash)} · prev {shortHash(event.prev_hash)}
        </span>
        {event.request_id && <> · requisição <span className="font-mono">{event.request_id}</span></>}
        {event.ip && <> · IP {event.ip}</>}
        {event.user_agent && <> · {event.user_agent.slice(0, 90)}</>}
      </p>
    </div>
  );
}

function LogDetail({ log }: { log: AppLogApi }) {
  return (
    <div className="w-[min(640px,80vw)] space-y-3">
      {log.error && (
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-300">Erro</p>
          <JsonPre value={log.error} />
        </div>
      )}
      {log.stack && (
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-300">Stack</p>
          <pre className="scroll-thin max-h-56 overflow-auto rounded-lg border border-zinc-800 bg-[#04060b] p-3 text-[11px] text-zinc-300">
            {log.stack}
          </pre>
        </div>
      )}
      {Object.keys(log.meta).length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-300">Meta</p>
          <JsonPre value={log.meta} />
        </div>
      )}
      <p className="text-[11px] text-zinc-500">
        {log.request_id && <>requisição <span className="font-mono">{log.request_id}</span> · </>}
        {log.user_id && <>usuário {log.user_id} · </>}
        {log.env && <>ambiente {log.env}</>}
      </p>
    </div>
  );
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const me = await getCurrentUser().catch(() => null);
  if (!me) redirect("/login?next=/admin/audit");
  if (me.role !== "admin") redirect("/dashboard");

  const scope = scopeCompanyIdForUser(me);
  const tabRaw = first(sp.tab);
  const tab = tabRaw === "logs" || tabRaw === "stats" ? tabRaw : "events";
  const raw = normalizeParams(sp);
  const pageParams = paginationParams(sp);

  let companyRows: { id: string; name: string }[] = [];
  try {
    companyRows = await db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .orderBy(asc(companies.name));
  } catch {
    companyRows = [];
  }
  const companyName = new Map(companyRows.map((c) => [c.id, c.name]));
  const companyLabel = (id: string | null) =>
    id === null ? "Plataforma" : (companyName.get(id) ?? id.slice(0, 8));

  const notice = first(sp.saved)
    ? "Configurações de auditoria salvas."
    : first(sp.purged) !== undefined
      ? `Expurgo concluído: ${first(sp.purged)} evento(s) e ${first(sp.purged_logs) ?? "0"} log(s) removidos.`
      : null;
  const errorParam = first(sp.error);

  const tabs = [
    { key: "events", label: "Eventos de auditoria" },
    { key: "logs", label: "Logs da aplicação" },
    { key: "stats", label: "Estatísticas & configurações" },
  ] as const;

  let body: React.ReactNode;
  try {
    if (tab === "events") {
      const parsed = auditEventListQuerySchema.safeParse(raw);
      const query = parsed.success ? parsed.data : auditEventListQuerySchema.parse({});
      const { items, pagination } = await listAuditEvents(query, scope);
      body = (
        <>
          <form method="get" action="/admin/audit" className="card-panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="tab" value="events" />
            <TextInput id="f-q" name="q" label="Buscar" size="sm" defaultValue={first(sp.q) ?? ""} placeholder="resumo, ação, ator…" />
            <SelectInput
              id="f-category"
              name="category"
              label="Categoria"
              size="sm"
              placeholderOption="Todas"
              defaultValue={first(sp.category) ?? ""}
              options={Object.entries(AUDIT_CATEGORY_LABELS).map(([value, label]) => ({ value, label }))}
            />
            <TextInput id="f-action" name="action" label="Ação exata" size="sm" defaultValue={first(sp.action) ?? ""} placeholder="ex.: auth.login" />
            <TextInput id="f-actor" name="actor_id" label="ID do ator" size="sm" defaultValue={first(sp.actor_id) ?? ""} placeholder="uuid do usuário" />
            {scope === undefined && (
              <SelectInput
                id="f-company"
                name="company_id"
                label="Empresa"
                size="sm"
                placeholderOption="Todas"
                defaultValue={first(sp.company_id) ?? ""}
                options={[
                  { value: "__platform__", label: "Plataforma (sem empresa)" },
                  ...companyRows.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            )}
            <DateInput id="f-from" name="from" label="De" size="sm" defaultValue={(first(sp.from) ?? "").slice(0, 10)} />
            <DateInput id="f-to" name="to" label="Até" size="sm" defaultValue={(first(sp.to) ?? "").slice(0, 10)} />
            <TextInput id="f-request" name="request_id" label="ID da requisição" size="sm" defaultValue={first(sp.request_id) ?? ""} />
            <div className="flex items-end gap-2">
              <button type="submit" className="btn-primary-native !min-h-9 flex-1">Filtrar</button>
              <Link href="/admin/audit" className="btn-ghost-native !min-h-9">Limpar</Link>
            </div>
          </form>

          <section className="card-panel overflow-hidden">
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 bg-[#070d18] text-left text-xs tracking-wide text-zinc-400 uppercase">
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">Ator</th>
                    <th className="px-4 py-3 font-semibold">Ação</th>
                    <th className="px-4 py-3 font-semibold">Entidade</th>
                    <th className="px-4 py-3 font-semibold">Resumo</th>
                    <th className="px-4 py-3 font-semibold">Empresa</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800">
                  {items.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-10 text-center text-zinc-500">Nenhum evento para os filtros.</td></tr>
                  )}
                  {items.map((event) => (
                    <tr key={event.id} className="hover:bg-zinc-800/50">
                      <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(event.created_at)}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-zinc-50">{event.actor_label ?? event.actor_id ?? event.actor_type}</p>
                        <p className="text-xs text-zinc-500">
                          {event.actor_type}
                          {event.actor_role ? ` · ${event.actor_role}` : ""}
                          {event.ip ? ` · ${event.ip}` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs text-zinc-100">{event.action}</span>
                        <span className="ml-2 rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300">
                          {categoryLabel(event.category)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-400">
                        {event.entity_type || "—"}
                        {event.entity_id ? <span className="block font-mono text-[11px]">{event.entity_id.slice(0, 18)}…</span> : null}
                      </td>
                      <td className="max-w-[320px] px-4 py-3 text-zinc-300">{event.summary}</td>
                      <td className="px-4 py-3 text-xs text-zinc-400">{companyLabel(event.company_id)}</td>
                      <td className="px-4 py-3">
                        <details className="group">
                          <summary className="btn-ghost-native !min-h-8 cursor-pointer list-none !px-3" aria-label={`Detalhes do evento ${event.action}`}>
                            Detalhes <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" aria-hidden />
                          </summary>
                          <div className="mt-2"><EventDetail event={event} /></div>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <Pagination pathname="/admin/audit" page={pagination.page} pages={pagination.pages} limit={pagination.limit} total={pagination.total} params={pageParams} />
        </>
      );
    } else if (tab === "logs") {
      const parsed = appLogListQuerySchema.safeParse(raw);
      const query = parsed.success ? parsed.data : appLogListQuerySchema.parse({});
      const { items, pagination } = await listAppLogs(query, scope);
      body = (
        <>
          <form method="get" action="/admin/audit" className="card-panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="tab" value="logs" />
            <TextInput id="l-q" name="q" label="Buscar" size="sm" defaultValue={first(sp.q) ?? ""} placeholder="mensagem ou módulo…" />
            <SelectInput
              id="l-level"
              name="level"
              label="Nível"
              size="sm"
              placeholderOption="Todos"
              defaultValue={first(sp.level) ?? ""}
              options={LOG_LEVELS.map((level) => ({ value: level, label: LOG_LEVEL_LABELS[level] }))}
            />
            <TextInput id="l-module" name="module" label="Módulo" size="sm" defaultValue={first(sp.module) ?? ""} placeholder="ex.: api, audit" />
            <TextInput id="l-request" name="request_id" label="ID da requisição" size="sm" defaultValue={first(sp.request_id) ?? ""} />
            <DateInput id="l-from" name="from" label="De" size="sm" defaultValue={(first(sp.from) ?? "").slice(0, 10)} />
            <DateInput id="l-to" name="to" label="Até" size="sm" defaultValue={(first(sp.to) ?? "").slice(0, 10)} />
            <div className="flex items-end gap-2">
              <button type="submit" className="btn-primary-native !min-h-9 flex-1">Filtrar</button>
              <Link href="/admin/audit?tab=logs" className="btn-ghost-native !min-h-9">Limpar</Link>
            </div>
          </form>

          <section className="card-panel overflow-hidden">
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 bg-[#070d18] text-left text-xs tracking-wide text-zinc-400 uppercase">
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">Nível</th>
                    <th className="px-4 py-3 font-semibold">Módulo</th>
                    <th className="px-4 py-3 font-semibold">Mensagem</th>
                    <th className="px-4 py-3 font-semibold">Requisição</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800">
                  {items.length === 0 && (
                    <tr><td colSpan={6} className="px-4 py-10 text-center text-zinc-500">Nenhum log para os filtros.</td></tr>
                  )}
                  {items.map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-800/50">
                      <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(log.created_at)}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${LEVEL_BADGE[log.level] ?? LEVEL_BADGE.info}`}>
                          {LOG_LEVEL_LABELS[log.level as keyof typeof LOG_LEVEL_LABELS] ?? log.level}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-300">{log.module}</td>
                      <td className="max-w-[420px] px-4 py-3 text-zinc-200">{log.message}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">{log.request_id?.slice(0, 18) ?? "—"}</td>
                      <td className="px-4 py-3">
                        <details className="group">
                          <summary className="btn-ghost-native !min-h-8 cursor-pointer list-none !px-3" aria-label="Detalhes do log">
                            Detalhes <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" aria-hidden />
                          </summary>
                          <div className="mt-2"><LogDetail log={log} /></div>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <Pagination pathname="/admin/audit" page={pagination.page} pages={pagination.pages} limit={pagination.limit} total={pagination.total} params={pageParams} />
        </>
      );
    } else {
      const daysRaw = Number(first(sp.days) ?? "7");
      const days = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 90 ? daysRaw : 7;
      const stats = await getAuditStats({ days, scopeCompanyId: scope });
      const settings = await getEffectiveSettings(scope ?? null);
      const exportQs = new URLSearchParams({ kind: "events", format: "csv", limit: "5000" });
      const exportLogsQs = new URLSearchParams({ kind: "logs", format: "csv", limit: "5000" });

      const statCard = (label: string, value: number, hint?: string, danger = false) => (
        <div className="card-panel p-4">
          <p className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
          <p className={`mt-1 text-2xl font-bold ${danger && value > 0 ? "text-red-300" : "text-zinc-50"}`}>{value}</p>
          {hint && <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>}
        </div>
      );
      const miniTable = (title: string, rows: { key: string; count: number }[]) => (
        <section className="card-panel overflow-hidden">
          <h3 className="border-b border-zinc-800 px-4 py-3 text-sm font-bold">{title}</h3>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-sm text-zinc-500">Sem registros no período.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-zinc-800">
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className="px-4 py-2.5 text-zinc-300">{r.key}</td>
                    <td className="px-4 py-2.5 text-right font-medium text-zinc-100">{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      );

      body = (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {[7, 30, 90].map((d) => (
              <Link
                key={d}
                href={`/admin/audit?tab=stats&days=${d}`}
                className={d === days ? "btn-primary-native !min-h-9 !px-3 text-sm" : "btn-ghost-native !min-h-9 !px-3 text-sm"}
              >
                Últimos {d} dias
              </Link>
            ))}
            <span className="ml-auto flex gap-2">
              <a href={`/api/admin/audit/export?${exportQs.toString()}`} className="btn-ghost-native !min-h-9 !px-3 text-sm">
                <Download className="h-4 w-4" aria-hidden /> Eventos (CSV)
              </a>
              <a href={`/api/admin/audit/export?${exportLogsQs.toString()}`} className="btn-ghost-native !min-h-9 !px-3 text-sm">
                <Download className="h-4 w-4" aria-hidden /> Logs (CSV)
              </a>
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {statCard(`Eventos (${days}d)`, stats.totals.events)}
            {statCard(`Logs (${days}d)`, stats.totals.logs)}
            {statCard("Erros (24h)", stats.totals.errors_24h, undefined, true)}
            {statCard("Logins (24h)", stats.totals.logins_24h)}
            {statCard("Falhas de login (24h)", stats.totals.failed_logins_24h, undefined, true)}
          </div>

          <section className="card-panel p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold">
              {stats.chain_integrity?.ok ? (
                <><ShieldCheck className="h-4 w-4 text-emerald-300" aria-hidden /> Hash-chain íntegra</>
              ) : (
                <><Link2Off className="h-4 w-4 text-red-300" aria-hidden /> Hash-chain com problema</>
              )}
            </h3>
            {stats.chain_integrity ? (
              <p className="mt-1 text-sm text-zinc-400">
                {stats.chain_integrity.ok
                  ? `${stats.chain_integrity.checked} evento(s) verificados (janela recente), ${stats.chain_integrity.gaps} lacuna(s) de expurgo. Cabeça: `
                  : `Evento ${stats.chain_integrity.broken_at_id} não confere. `}
                <span className="font-mono text-xs">{stats.chain_integrity.head_hash ? shortHash(stats.chain_integrity.head_hash) : "—"}</span>
              </p>
            ) : (
              <p className="mt-1 text-sm text-zinc-400">Sem eventos para verificar.</p>
            )}
            <p className="mt-2 text-xs text-zinc-500">
              Verificação completa via <span className="font-mono">GET /api/admin/audit/verify?limit=5000</span>.
            </p>
          </section>

          {stats.anomalies.length > 0 ? (
            <section className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-amber-200">
                <AlertTriangle className="h-4 w-4" aria-hidden /> Anomalias recentes
              </h3>
              <ul className="mt-2 space-y-1.5 text-sm text-amber-100/90">
                {stats.anomalies.map((a, i) => (
                  <li key={`${a.kind}-${a.key ?? i}`}>
                    <span className="font-semibold">{a.title}</span> — {a.detail}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section className="card-panel p-5 text-sm text-zinc-400">
              Nenhuma anomalia na última hora (logins falhados, exclusões, exportações e erros dentro dos limites).
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            {miniTable("Por categoria", stats.by_category.map((r) => ({ key: categoryLabel(r.key), count: r.count })))}
            {miniTable("Ações principais", stats.top_actions)}
            {miniTable("Atores principais", stats.top_actors.map((r) => ({ key: r.actor_label ?? r.actor_id ?? "—", count: r.count })))}
            {miniTable("Logs por nível", stats.by_level.map((r) => ({ key: LOG_LEVEL_LABELS[r.key as keyof typeof LOG_LEVEL_LABELS] ?? r.key, count: r.count })))}
            {miniTable("Módulos com mais logs", stats.top_modules)}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card-panel p-5">
              <h3 className="text-base font-bold">Configurações</h3>
              <p className="mt-1 text-sm text-zinc-400">
                {scope ? `Empresa ${companyLabel(scope)}.` : "Plataforma (vale para todas as empresas sem configuração própria)."}
              </p>
              <form action={updateAuditSettingsAction} className="mt-4 space-y-3">
                {scope === undefined && (
                  <SelectInput
                    id="s-company"
                    name="company_id"
                    label="Empresa (vazio = plataforma)"
                    size="sm"
                    placeholderOption="Plataforma"
                    defaultValue=""
                    options={companyRows.map((c) => ({ value: c.id, label: c.name }))}
                  />
                )}
                <CheckboxInput id="s-enabled" name="enabled" label="Auditoria habilitada" value="on" defaultChecked={settings.enabled} />
                <SelectInput
                  id="s-level"
                  name="min_level"
                  label="Nível mínimo de log (banco)"
                  size="sm"
                  required
                  defaultValue={settings.minLevel}
                  options={LOG_LEVELS.map((level) => ({ value: level, label: LOG_LEVEL_LABELS[level] }))}
                  helpText={<>Emite para o console conforme <span className="font-mono">AUDIT_LOG_LEVEL</span> (atual: {stats.min_level_env}); a retenção abaixo controla a limpeza.</>}
                />
                <div className="grid grid-cols-2 gap-3">
                  <NumberInput id="s-ra" name="retention_days_audit" label="Retenção auditoria (dias)" size="sm" required min={30} max={3650} defaultValue={String(settings.retentionDaysAudit)} />
                  <NumberInput id="s-rl" name="retention_days_logs" label="Retenção logs (dias)" size="sm" required min={7} max={3650} defaultValue={String(settings.retentionDaysLogs)} />
                </div>
                <button type="submit" className="btn-primary-native !min-h-9">Salvar configurações</button>
              </form>
            </section>

            <section className="card-panel border-red-400/20 p-5">
              <h3 className="flex items-center gap-2 text-base font-bold text-red-200">
                <Trash2 className="h-4 w-4" aria-hidden /> Expurgo por retenção
              </h3>
              <p className="mt-1 text-sm text-zinc-400">
                Remove eventos e logs anteriores ao corte. O expurgo é registrado como evento de auditoria e a cadeia restante continua verificável.
              </p>
              <form action={purgeAuditAction} className="mt-4 space-y-3">
                <NumberInput id="p-days" name="older_than_days" label="Apagar anteriores a (dias; vazio = retenção configurada)" size="sm" min={1} max={3650} placeholder="ex.: 180" />
                <CheckboxInput id="p-confirm" name="confirm" label="Confirmo a exclusão permanente dos registros antigos." value="on" required />
                <button type="submit" className="btn-ghost-native !min-h-9 border-red-400/40 text-red-200 hover:bg-red-400/10">
                  Executar expurgo
                </button>
              </form>
            </section>
          </div>
        </>
      );
    }
  } catch (err) {
    console.error("[admin/audit]", err);
    return <DbErrorPanel />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <ScrollText className="h-4 w-4" aria-hidden />
          </span>
          Auditoria &amp; logs
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Trilha imutável de ações (com hash-chain), logs estruturados da aplicação, anomalias e retenção.
          Acesso restrito a administradores.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{notice}</div>
      )}
      {errorParam && (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>
      )}

      <nav aria-label="Abas de auditoria" className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={t.key === "events" ? "/admin/audit" : `/admin/audit?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={tab === t.key ? "btn-primary-native !min-h-9 !px-3 text-sm" : "btn-ghost-native !min-h-9 !px-3 text-sm"}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {body}
    </div>
  );
}
