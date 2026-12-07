import Link from "next/link";
import { ChevronDown, Eye, Megaphone, Plus, Search } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { CAMPAIGN_CHANNELS_ORDER, CampaignStatusChip, ChannelChip } from "@/components/campaign-badges";
import { formatDate } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { getChannelStatusesForCompany } from "@/lib/integrations/connections";
import { listCampaigns } from "@/lib/campaigns";
import { listCompanies, listNiches } from "@/lib/services";
import type { CampaignChannel, CampaignStatus } from "@/db/schema";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const STATUSES: { value: CampaignStatus; label: string }[] = [
  { value: "draft", label: "Rascunho" },
  { value: "scheduled", label: "Agendada" },
  { value: "sending", label: "Enviando" },
  { value: "paused", label: "Pausada" },
  { value: "completed", label: "Concluída" },
  { value: "failed", label: "Falhou" },
  { value: "cancelled", label: "Cancelada" },
];

/* Pílulas de filtro (mesmo estilo de Leads): vidro, raio total, foco azul do sistema. */
const pillField =
  "h-11 w-full rounded-full border border-white/[0.09] bg-white/[0.06] text-sm text-zinc-50 backdrop-blur transition outline-none placeholder:text-zinc-500 focus:border-[#0a84ff] focus:ring-2 focus:ring-[#0a84ff]/25";
const pillSelect = `${pillField} cursor-pointer appearance-none pr-9 pl-4 [&>option]:text-zinc-900`;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const scope = await getScope();

  const companyId = first(params.company_id) || scope.companyId || undefined;
  const nicheId = first(params.niche_id) || scope.nicheId || undefined;
  const status = (first(params.status) || undefined) as CampaignStatus | undefined;
  const channel = (first(params.channel) || undefined) as CampaignChannel | undefined;
  const q = first(params.q) || undefined;
  const pageNum = Math.max(1, Number(first(params.page) ?? "1") || 1);
  const limit = 25;

  let data, niches, companies;
  try {
    [data, niches, companies] = await Promise.all([
      listCampaigns({ company_id: companyId, niche_id: nicheId, status, channel, q, page: pageNum, limit }),
      listNiches(),
      listCompanies(),
    ]);
  } catch (err) {
    console.error("[campaigns]", err);
    return <DbErrorPanel />;
  }

  const channelConfig = await getChannelStatusesForCompany(companyId ?? null).catch(() => []);
  const companyName = new Map(companies.map(({ company }) => [company.id, company.name]));
  const nicheName = new Map(niches.map((n) => [n.id, n.name]));
  const companyNiches = new Map(companies.map(({ company, nicheIds }) => [company.id, nicheIds]));
  const nichesForCompany = companyId
    ? niches.filter((n) => companyNiches.get(companyId)?.includes(n.id))
    : niches;

  const pageHref = (p: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (companyId) sp.set("company_id", companyId);
    if (nicheId) sp.set("niche_id", nicheId);
    if (status) sp.set("status", status);
    if (channel) sp.set("channel", channel);
    sp.set("page", String(p));
    return `/campaigns?${sp.toString()}`;
  };

  const notice = first(params.notice);
  const errorNotice = first(params.error);
  const canEdit = scope.role === "admin" || scope.role === "operator";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <Megaphone className="h-4 w-4" aria-hidden />
            </span>
            Campanhas
          </h1>
          <p className="mt-1 text-[13px] text-zinc-400">
            {data.total} campanha(s) · página {data.page} de {data.pages} · SMS, WhatsApp, e-mail e Telegram
          </p>
        </div>
        {canEdit && (
          <Link href="/campaigns/nova" className="btn-primary-native">
            <Plus className="h-4 w-4" aria-hidden /> Nova campanha
          </Link>
        )}
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>
      )}
      {errorNotice && (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">{errorNotice}</div>
      )}

      {/* Provedores por canal */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Provedores configurados">
        {channelConfig.map((cfg) => (
          <div key={cfg.channel} className="card-panel flex items-center justify-between gap-3 px-4 py-3">
            <ChannelChip channel={cfg.channel} />
            <div className="text-right">
              <p className={`text-xs font-semibold ${cfg.configured ? "text-emerald-300" : "text-amber-300"}`}>
                {cfg.configured ? "Configurado" : "Simulado"}
              </p>
              <p className="text-[11px] text-zinc-500">{cfg.detail}</p>
            </div>
          </div>
        ))}
      </section>
      <p className="-mt-3 text-xs text-zinc-500">
        Canal sem provedor conectado (em <Link href="/integrations" className="font-medium text-blue-300 underline">Integrações</Link> ou
        no <span className="font-mono">.env</span> global) roda em modo simulado: a entrega é registrada como{" "}
        <strong>simulada</strong>, sem envio real.
      </p>

      <form method="get" action="/campaigns" className="card-panel flex flex-wrap items-center gap-2.5 p-3" role="search">
        <div className="relative min-w-[230px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <label className="sr-only" htmlFor="f-q">Busca</label>
          <input id="f-q" name="q" defaultValue={q ?? ""} placeholder="nome da campanha…" className={`${pillField} pr-4 pl-10`} />
        </div>
        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-company">Empresa</label>
          <select id="f-company" name="company_id" defaultValue={companyId ?? ""} className={`${pillSelect} sm:w-[170px]`}>
            <option value="">Empresa</option>
            {companies.map(({ company }) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
        </div>
        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-niche">Nicho</label>
          <select id="f-niche" name="niche_id" defaultValue={nicheId ?? ""} className={`${pillSelect} sm:w-[160px]`}>
            <option value="">Nicho</option>
            {(nichesForCompany.length ? nichesForCompany : niches).map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
        </div>
        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-channel">Canal</label>
          <select id="f-channel" name="channel" defaultValue={channel ?? ""} className={`${pillSelect} sm:w-[150px]`}>
            <option value="">Canal</option>
            {CAMPAIGN_CHANNELS_ORDER.map((ch) => (
              <option key={ch} value={ch}>
                {ch === "whatsapp" ? "WhatsApp" : ch === "email" ? "E-mail" : ch === "sms" ? "SMS" : "Telegram"}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
        </div>
        <div className="relative w-full sm:w-auto">
          <label className="sr-only" htmlFor="f-status">Status</label>
          <select id="f-status" name="status" defaultValue={status ?? ""} className={`${pillSelect} sm:w-[160px]`}>
            <option value="">Status</option>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
        </div>
        <button type="submit" className="btn-primary-native h-11">
          Filtrar
        </button>
        <Link href="/campaigns" className="btn-ghost-native h-11">
          Limpar
        </Link>
      </form>

      <div className="card-panel overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-white/[0.07] bg-white/[0.04] text-left text-[11px] tracking-wide text-zinc-400 uppercase">
                <th className="px-4 py-3 font-semibold">Campanha</th>
                <th className="px-4 py-3 font-semibold">Canais</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Público</th>
                <th className="px-4 py-3 font-semibold">Entregas</th>
                <th className="px-4 py-3 font-semibold">Agendada / Criada</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {data.items.map(({ campaign, stats }) => (
                <tr key={campaign.id} className="transition hover:bg-white/[0.04]">
                  <td className="px-4 py-3">
                    <Link href={`/campaigns/${campaign.id}`} className="font-medium text-zinc-50 hover:text-blue-200 hover:underline">
                      {campaign.name}
                    </Link>
                    <p className="text-xs text-zinc-400">
                      {companyName.get(campaign.companyId) ?? "—"} · {campaign.nicheId ? nicheName.get(campaign.nicheId) ?? "—" : "todos os nichos"}
                    </p>
                    {campaign.description && <p className="mt-0.5 line-clamp-1 max-w-72 text-xs text-zinc-500">{campaign.description}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {(campaign.channels ?? []).map((ch) => (
                        <ChannelChip key={ch} channel={ch} />
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <CampaignStatusChip status={campaign.status} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">{campaign.audienceCount}</td>
                  <td className="px-4 py-3 text-xs text-zinc-300">
                    {stats.total === 0 ? (
                      "—"
                    ) : (
                      <>
                        <span className="text-emerald-300">{stats.sent} enviada(s)</span>
                        {stats.simulated > 0 && <> · <span className="text-violet-300">{stats.simulated} simulada(s)</span></>}
                        {stats.failed > 0 && <> · <span className="text-red-300">{stats.failed} falha(s)</span></>}
                        {stats.pending > 0 && <> · <span className="text-amber-300">{stats.pending} pendente(s)</span></>}
                        {stats.skipped > 0 && <> · <span className="text-zinc-500">{stats.skipped} ignorada(s)</span></>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
                    {campaign.scheduledAt ? formatDate(campaign.scheduledAt) : formatDate(campaign.createdAt)}
                    <span className="block text-[11px] text-zinc-500">{campaign.scheduledAt ? "agendamento" : "criação"}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/campaigns/${campaign.id}`} className="inline-flex items-center gap-1.5 font-medium text-blue-300 hover:text-blue-200 hover:underline">
                      <Eye className="h-4 w-4" aria-hidden /> Detalhes
                    </Link>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-zinc-400">
                    Nenhuma campanha encontrada.{" "}
                    {canEdit && (
                      <Link href="/campaigns/nova" className="font-medium text-blue-300 underline">Criar campanha</Link>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-zinc-400">Página {data.page} de {data.pages}</span>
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
