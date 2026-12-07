import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronDown, Eye, Inbox, Mail, Phone, Plus, Users } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { DebouncedSearchInput } from "@/components/form-fields";
import { ExportDialog, type ExportColumnOption } from "@/components/export-dialog";
import { Pagination, buildPageHref, type PaginationParams } from "@/components/pagination";
import { StatusChip } from "@/components/status-chip";
import { formatDate, formatMetadataValue, initials, maskCpf } from "@/lib/format";
import { listEffectiveLeadFields } from "@/lib/lead-fields";
import { getScope } from "@/lib/scope";
import { listCompanies, listLeads, listNiches, type LeadListParams } from "@/lib/services";
import { NATIVE_EXPORT_COLUMNS } from "@/lib/lead-io-service";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const PER_PAGE_OPTIONS = [10, 25, 50, 100];
const SORT_FIELDS = ["created_at", "updated_at", "last_activity_at", "name", "email", "score", "status"] as const;
type SortField = (typeof SORT_FIELDS)[number];

/* Pílulas de filtro (mesmo estilo do topo/Dashboard): vidro, raio total, foco azul do sistema. */
const pillField =
  "h-11 w-full rounded-full border border-white/[0.09] bg-white/[0.06] text-sm text-zinc-50 backdrop-blur transition outline-none placeholder:text-zinc-500 focus:border-[#0a84ff] focus:ring-2 focus:ring-[#0a84ff]/25";
const pillSelect = `${pillField} cursor-pointer appearance-none pr-9 pl-4 [&>option]:text-zinc-900`;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const scope = await getScope();

  const companyId = first(params.company_id) || scope.companyId || undefined;
  const nicheId = first(params.niche_id) || scope.nicheId || undefined;
  const status = first(params.status) || undefined;
  const source = first(params.source) || undefined;
  const q = first(params.q) || undefined;
  const tag = first(params.tag) || undefined;
  const page = Math.max(1, Number(first(params.page) ?? "1") || 1);
  const perPageRaw = Number(first(params.per_page) ?? first(params.limit) ?? "25") || 25;
  const limit = PER_PAGE_OPTIONS.includes(perPageRaw) ? perPageRaw : Math.min(100, Math.max(1, perPageRaw));
  const sortRaw = first(params.sort);
  const sort: SortField = (SORT_FIELDS as readonly string[]).includes(sortRaw ?? "") ? (sortRaw as SortField) : "created_at";
  const orderRaw = first(params.order);
  const order: "asc" | "desc" | undefined = orderRaw === "asc" || orderRaw === "desc" ? orderRaw : undefined;
  const createdFrom = first(params.created_from) || undefined;
  const createdTo = first(params.created_to) || undefined;

  // Filtros por campo dinamico (cf_<key>=<valor>).
  const customFilters: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const val = first(v);
    if (k.startsWith("cf_") && val) customFilters[k.slice(3)] = val;
  }

  let data, niches, companies, effectiveFields: Awaited<ReturnType<typeof listEffectiveLeadFields>>;
  try {
    const listParams: LeadListParams = {
      company_id: companyId,
      niche_id: nicheId,
      status,
      source,
      q,
      tag,
      page,
      limit,
      sort,
      order,
      created_from: createdFrom,
      created_to: createdTo,
      custom_filters: Object.keys(customFilters).length ? customFilters : undefined,
    };
    [data, niches, companies] = await Promise.all([
      listLeads(listParams),
      listNiches(),
      listCompanies(),
    ]);
    effectiveFields = nicheId
      ? await listEffectiveLeadFields(nicheId, companyId ?? null).catch(() => [])
      : [];
  } catch (err) {
    console.error("[leads]", err);
    return <DbErrorPanel />;
  }

  const nicheById = new Map(niches.map((n) => [n.id, n]));
  const companyName = new Map(companies.map(({ company }) => [company.id, company.name]));
  const companyNiches = new Map(companies.map(({ company, nicheIds }) => [company.id, nicheIds]));

  // Etapas para o filtro: nicho selecionado ou uniao de todos
  const stageOptions = (() => {
    const map = new Map<string, string>();
    const sourceNiches = nicheId ? niches.filter((n) => n.id === nicheId) : niches;
    for (const n of sourceNiches) for (const s of n.stages ?? []) if (!map.has(s.key)) map.set(s.key, s.label);
    return [...map.entries()];
  })();

  const nichesForCompany = companyId
    ? niches.filter((n) => companyNiches.get(companyId)?.includes(n.id))
    : niches;

  // Estado atual (filtros/ordenacao) preservado na URL em paginacao e ordenacao.
  const currentParams: PaginationParams = {
    q,
    company_id: companyId,
    niche_id: nicheId,
    status,
    source,
    tag,
    created_from: createdFrom,
    created_to: createdTo,
    sort: sort !== "created_at" ? sort : undefined,
    order,
    per_page: String(limit),
    ...Object.fromEntries(Object.entries(customFilters).map(([k, v]) => [`cf_${k}`, v])),
  };

  const sortHref = (field: SortField) => {
    const isCurrent = sort === field;
    const defaultOrder = field === "name" || field === "email" || field === "status" ? "asc" : "desc";
    const nextOrder = isCurrent ? (order ?? defaultOrder) === "asc" ? "desc" : "asc" : defaultOrder;
    return buildPageHref("/leads", currentParams, { sort: field, order: nextOrder, page: undefined });
  };
  const SortHeader = ({ field, label, className }: { field: SortField; label: string; className?: string }) => {
    const active = sort === field;
    const ariaSort = active ? (order === "asc" ? "ascending" : "descending") : undefined;
    return (
      <th className={className ?? "px-4 py-3 font-semibold"} aria-sort={ariaSort}>
        <Link
          href={sortHref(field)}
          className="inline-flex items-center gap-1 hover:text-zinc-100"
          aria-label={`Ordenar por ${label}`}
        >
          {label}
          {active ? (
            order === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />
          ) : null}
        </Link>
      </th>
    );
  };

  // Colunas dinamicas visiveis (show_in_list), ate 4, apos as nativas.
  const listFields = effectiveFields.filter((f) => f.show_in_list).slice(0, 4);
  const filterableFields = effectiveFields.filter((f) => f.filterable);

  // Exportacao: filtros atuais + colunas (nativas + dinamicas do escopo).
  const exportFilters: Record<string, unknown> = {
    q,
    company_id: companyId,
    niche_id: nicheId,
    status,
    source,
    tag,
    created_from: createdFrom,
    created_to: createdTo,
    ...(sort !== "created_at" ? { sort } : {}),
    ...(order ? { order } : {}),
    ...(Object.keys(customFilters).length ? { custom_filters: customFilters } : {}),
  };
  const exportColumns: ExportColumnOption[] = [
    ...NATIVE_EXPORT_COLUMNS.filter((c) => c.key !== "id").map((c) => ({ key: c.key, label: c.label })),
    ...effectiveFields.map((f) => ({ key: `cf:${f.key}`, label: f.label })),
  ];
  const visibleColumnKeys: string[] = [
    "name",
    "email",
    "phone",
    "company",
    "niche",
    "status",
    "source",
    "score",
    "created_at",
    ...listFields.map((f) => `cf:${f.key}`),
  ];

  const importedTotal = first(params.imported);
  const importedNotice = importedTotal
    ? `Importação concluída: ${importedTotal} lead(s) processado(s) — ${first(params.created) ?? "0"} criado(s), ${first(params.updated) ?? "0"} atualizado(s), ${first(params.skipped) ?? "0"} ignorado(s).${first(params.errors) ? ` ${first(params.errors)} com erro.` : ""}`
    : null;

  const hasFilters = Boolean(
    q || status || source || tag || createdFrom || createdTo ||
    first(params.company_id) || first(params.niche_id) || Object.keys(customFilters).length,
  );
  const columnCount = 8 + listFields.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <Users className="h-4 w-4" aria-hidden />
            </span>
            Leads
          </h1>
          <p className="mt-1 text-[13px] text-zinc-400">
            {data.total} registro(s) · página {data.page} de {data.pages}
          </p>
        </div>
        <div className="flex gap-2">
          <ExportDialog filters={exportFilters} columns={exportColumns} defaultSelectedKeys={visibleColumnKeys} />
          {scope.role !== "viewer" && (
            <Link href="/leads/novo" className="btn-primary-native">
              <Plus className="h-4 w-4" aria-hidden /> Novo lead
            </Link>
          )}
        </div>
      </div>

      {importedNotice && (
        <div role="status" className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{importedNotice}</div>
      )}

      {/* Filtros em pílulas (busca com debounce de 300ms) */}
      <form method="get" action="/leads" className="card-panel flex flex-wrap items-center gap-2.5 p-3" role="search">
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="order" value={order ?? ""} />
        <input type="hidden" name="per_page" value={String(limit)} />
        <div className="min-w-[230px] flex-1">
          <DebouncedSearchInput
            id="f-q"
            name="q"
            defaultValue={q ?? ""}
            placeholder="nome, e-mail, telefone, CPF…"
            className={`${pillField} pr-4 pl-10`}
          />
        </div>

        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-company">Empresa</label>
          <select id="f-company" name="company_id" defaultValue={companyId ?? ""} className={`${pillSelect} sm:w-[170px]`}>
            <option value="">Empresa</option>
            {companies.map(({ company }) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500"
            aria-hidden
          />
        </div>

        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-niche">Nicho</label>
          <select id="f-niche" name="niche_id" defaultValue={nicheId ?? ""} className={`${pillSelect} sm:w-[160px]`}>
            <option value="">Nicho</option>
            {(nichesForCompany.length ? nichesForCompany : niches).map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500"
            aria-hidden
          />
        </div>

        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-status">Etapa</label>
          <select id="f-status" name="status" defaultValue={status ?? ""} className={`${pillSelect} sm:w-[160px]`}>
            <option value="">Etapa</option>
            {stageOptions.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500"
            aria-hidden
          />
        </div>

        <div className="w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-source">Origem</label>
          <input
            id="f-source"
            name="source"
            defaultValue={source ?? ""}
            placeholder="Origem (api, manual…)"
            className={`${pillField} px-4 sm:w-[170px]`}
          />
        </div>

        <div className="w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-tag">Tag</label>
          <input
            id="f-tag"
            name="tag"
            defaultValue={tag ?? ""}
            placeholder="Tag"
            className={`${pillField} px-4 sm:w-[130px]`}
          />
        </div>

        {filterableFields.map((field) => {
          const fieldName = `cf_${field.key}`;
          const opts = (field.options ?? []).map((o) => (typeof o === "string" ? o : o.value));
          return (
            <div key={field.key} className="relative w-full sm:w-auto">
              <label className="sr-only" htmlFor={`f-${fieldName}`}>{field.label}</label>
              {opts.length > 0 ? (
                <>
                  <select
                    id={`f-${fieldName}`}
                    name={fieldName}
                    defaultValue={customFilters[field.key] ?? ""}
                    className={`${pillSelect} sm:w-[160px]`}
                  >
                    <option value="">{field.label}</option>
                    {opts.map((o) => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500"
                    aria-hidden
                  />
                </>
              ) : (
                <input
                  id={`f-${fieldName}`}
                  name={fieldName}
                  defaultValue={customFilters[field.key] ?? ""}
                  placeholder={field.label}
                  className={`${pillField} px-4 sm:w-[150px]`}
                />
              )}
            </div>
          );
        })}

        <button type="submit" className="btn-primary-native h-11">
          Filtrar
        </button>
        {hasFilters && (
          <Link href="/leads" className="btn-ghost-native h-11">
            Limpar
          </Link>
        )}
      </form>

      {/* Tabela (ordenacao server-side; colunas dinamicas show_in_list) */}
      <div className="card-panel overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-white/[0.07] bg-white/[0.04] text-left text-[11px] tracking-wide text-zinc-400 uppercase">
                <SortHeader field="name" label="Lead" className="px-5 py-3 font-semibold" />
                <th className="px-4 py-3 font-semibold">Contato</th>
                <th className="px-4 py-3 font-semibold">Empresa / Nicho</th>
                <SortHeader field="status" label="Etapa" />
                <th className="px-4 py-3 font-semibold">Origem</th>
                {listFields.map((f) => (
                  <th key={f.key} className="px-4 py-3 font-semibold">{f.label}</th>
                ))}
                <SortHeader field="score" label="Score" />
                <SortHeader field="last_activity_at" label="Atualizado" />
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {data.items.map((lead) => (
                <tr key={lead.id} className="transition hover:bg-white/[0.04]">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-400/25 bg-blue-500/15 text-xs font-bold text-blue-200">
                        {initials(lead.name)}
                      </span>
                      <div className="min-w-0">
                        <Link href={`/leads/${lead.id}`} className="font-medium text-zinc-50 hover:text-blue-200 hover:underline">
                          {lead.name}
                        </Link>
                        <p className="text-xs text-zinc-500">CPF {maskCpf(lead.cpf)}</p>
                        {Array.isArray(lead.metadata?.tags) && (lead.metadata.tags as unknown[]).length > 0 && (
                          <p className="mt-1 flex flex-wrap gap-1">
                            {(lead.metadata.tags as unknown[]).slice(0, 3).map((t) => (
                              <span key={String(t)} className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                                {String(t)}
                              </span>
                            ))}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <p className="flex max-w-56 items-center gap-1.5 truncate">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden />
                      <span className="truncate">{lead.email ?? "—"}</span>
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden />
                      {lead.phone ?? "—"}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p>{companyName.get(lead.companyId) ?? "—"}</p>
                    <p className="text-xs text-zinc-400">{nicheById.get(lead.nicheId)?.name ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <StatusChip status={lead.status} stages={nicheById.get(lead.nicheId)?.stages} />
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{lead.source}</td>
                  {listFields.map((f) => (
                    <td key={f.key} className="max-w-44 truncate px-4 py-3 text-zinc-300">
                      {formatMetadataValue((lead.metadata ?? {})[f.key])}
                    </td>
                  ))}
                  <td className="px-4 py-3">
                    <div
                      className="flex items-center gap-2"
                      role="meter"
                      aria-label={`Score ${lead.score}`}
                      aria-valuenow={lead.score}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden>
                        <span
                          className="block h-full rounded-full bg-[linear-gradient(90deg,#0a84ff,#5e5ce6)]"
                          style={{ width: `${Math.min(100, Math.max(0, lead.score))}%` }}
                        />
                      </span>
                      <span className="font-semibold text-white tabular-nums">{lead.score}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(lead.lastActivityAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/leads/${lead.id}`} className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-blue-300 hover:text-blue-200 hover:underline">
                      <Eye className="h-4 w-4" aria-hidden />
                      Detalhes
                    </Link>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={columnCount} className="px-4 py-12 text-center text-zinc-400">
                    <span className="flex flex-col items-center gap-2">
                      <Inbox className="h-8 w-8 text-zinc-600" aria-hidden />
                      <span>
                        Nenhum lead encontrado com os filtros.{" "}
                        <Link href="/leads/novo" className="font-medium text-blue-300 underline">Criar lead</Link>
                      </span>
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Pagination pathname="/leads" page={data.page} pages={data.pages} limit={limit} total={data.total} params={currentParams} />
    </div>
  );
}
