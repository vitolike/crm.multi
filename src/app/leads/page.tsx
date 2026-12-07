import Link from "next/link";
import { Download, Eye, Inbox, Mail, Phone, Plus, Users } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { StatusChip } from "@/components/status-chip";
import { formatDate, initials, maskCpf } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { listCompanies, listLeads, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const scope = await getScope();

  const companyId = first(params.company_id) || scope.companyId || undefined;
  const nicheId = first(params.niche_id) || scope.nicheId || undefined;
  const status = first(params.status) || undefined;
  const source = first(params.source) || undefined;
  const q = first(params.q) || undefined;
  const page = Math.max(1, Number(first(params.page) ?? "1") || 1);
  const limit = 25;

  let data, niches, companies;
  try {
    [data, niches, companies] = await Promise.all([
      listLeads({ company_id: companyId, niche_id: nicheId, status, source, q, page, limit }),
      listNiches(),
      listCompanies(),
    ]);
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

  const pageHref = (p: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (companyId) sp.set("company_id", companyId);
    if (nicheId) sp.set("niche_id", nicheId);
    if (status) sp.set("status", status);
    if (source) sp.set("source", source);
    sp.set("page", String(p));
    return `/leads?${sp.toString()}`;
  };

  const nichesForCompany = companyId
    ? niches.filter((n) => companyNiches.get(companyId)?.includes(n.id))
    : niches;

  const exportHref = (() => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (companyId) sp.set("company_id", companyId);
    if (nicheId) sp.set("niche_id", nicheId);
    if (status) sp.set("status", status);
    if (source) sp.set("source", source);
    return `/api/export?${sp.toString()}`;
  })();
  const importedTotal = first(params.imported);
  const importedNotice = importedTotal
    ? `Importação concluída: ${importedTotal} lead(s) processado(s) — ${first(params.created) ?? "0"} criado(s), ${first(params.updated) ?? "0"} atualizado(s), ${first(params.skipped) ?? "0"} ignorado(s).`
    : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <Users className="h-4 w-4" aria-hidden />
            </span>
            Leads
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            {data.total} registro(s) · página {data.page} de {data.pages}
          </p>
        </div>
        <div className="flex gap-2">
          <a href={exportHref} className="btn-ghost-native">
            <Download className="h-4 w-4" aria-hidden /> Exportar CSV
          </a>
          {scope.role !== "viewer" && (
            <Link href="/leads/novo" className="btn-primary-native">
              <Plus className="h-4 w-4" aria-hidden /> Novo lead
            </Link>
          )}
        </div>
      </div>

      {importedNotice && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{importedNotice}</div>
      )}

      <form method="get" action="/leads" className="card-panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <label className="field-label" htmlFor="f-q">Busca</label>
          <input id="f-q" name="q" defaultValue={q ?? ""} placeholder="nome, e-mail, telefone, CPF…" className="field-input" />
        </div>
        <div>
          <label className="field-label" htmlFor="f-company">Empresa</label>
          <select id="f-company" name="company_id" defaultValue={companyId ?? ""} className="field-input">
            <option value="">Todas</option>
            {companies.map(({ company }) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="f-niche">Nicho</label>
          <select id="f-niche" name="niche_id" defaultValue={nicheId ?? ""} className="field-input">
            <option value="">Todos</option>
            {(nichesForCompany.length ? nichesForCompany : niches).map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="f-status">Etapa</label>
          <select id="f-status" name="status" defaultValue={status ?? ""} className="field-input">
            <option value="">Todas</option>
            {stageOptions.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="f-source">Origem</label>
          <input id="f-source" name="source" defaultValue={source ?? ""} placeholder="api, manual…" className="field-input" />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="btn-primary-native">Filtrar</button>
          <Link href="/leads" className="btn-ghost-native">Limpar</Link>
        </div>
      </form>

      <div className="card-panel overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-800/50 text-left text-xs tracking-wide text-zinc-400 uppercase">
                <th className="px-4 py-3 font-semibold">Lead</th>
                <th className="px-4 py-3 font-semibold">Contato</th>
                <th className="px-4 py-3 font-semibold">Empresa / Nicho</th>
                <th className="px-4 py-3 font-semibold">Etapa</th>
                <th className="px-4 py-3 font-semibold">Origem</th>
                <th className="px-4 py-3 font-semibold">Score</th>
                <th className="px-4 py-3 font-semibold">Atualizado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {data.items.map((lead) => (
                <tr key={lead.id} className="hover:bg-zinc-800/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-xs font-bold text-blue-200">
                        {initials(lead.name)}
                      </span>
                      <div className="min-w-0">
                        <Link href={`/leads/${lead.id}`} className="font-medium text-zinc-50 hover:text-blue-200 hover:underline">
                          {lead.name}
                        </Link>
                        <p className="text-xs text-zinc-400">CPF {maskCpf(lead.cpf)}</p>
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
                  <td className="px-4 py-3 font-medium">{lead.score}</td>
                  <td className="px-4 py-3 text-zinc-400">{formatDate(lead.lastActivityAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/leads/${lead.id}`} className="inline-flex items-center gap-1.5 font-medium text-blue-300 hover:text-blue-200 hover:underline">
                      <Eye className="h-4 w-4" aria-hidden />
                      Detalhes
                    </Link>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-zinc-400">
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

      <div className="flex items-center justify-between text-sm">
        <span className="text-zinc-400">
          Página {data.page} de {data.pages}
        </span>
        <div className="flex gap-2">
          {data.page > 1 ? (
            <Link href={pageHref(data.page - 1)} className="btn-ghost-native">← Anterior</Link>
          ) : (
            <span className="btn-ghost-native opacity-50">← Anterior</span>
          )}
          {data.page < data.pages ? (
            <Link href={pageHref(data.page + 1)} className="btn-ghost-native">Próxima →</Link>
          ) : (
            <span className="btn-ghost-native opacity-50">Próxima →</span>
          )}
        </div>
      </div>
    </div>
  );
}
