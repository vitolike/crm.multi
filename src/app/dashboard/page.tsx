import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CircleAlert,
  Eye,
  History,
  LayoutDashboard,
  Plug2,
  Plus,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import { FollowUpFeatured, type FollowUpItem } from "@/components/follow-up-featured";
import { DbErrorPanel } from "@/components/db-error";
import { StatusChip } from "@/components/status-chip";
import { formatDate, formatDateOnly, initials, maskCpf, stageColor, stageLabel } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { getStats, listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

/* Rótulo/cor genérica por chave de etapa (agregado entre nichos, sem stages do nicho). */
const STAGE_LABELS: Record<string, string> = {
  novo: "Novo",
  contato: "Contato",
  qualificado: "Qualificado",
  proposta: "Proposta",
  ganho: "Ganho",
  perdido: "Perdido",
  ativo: "Ativo",
  primeiro_deposito: "Primeiro depósito",
  atendido: "Atendido",
  risco: "Risco",
  kyc_pendente: "KYC pendente",
  cadastro: "Cadastro",
  agendado: "Agendado",
};

function genericStageLabel(key: string): string {
  return STAGE_LABELS[key] ?? key.replace(/_/g, " ");
}

function genericStageColor(key: string): string {
  if (["ganho", "ativo", "primeiro_deposito", "atendido", "qualificado"].includes(key)) return "#64d2ff";
  if (["perdido", "risco"].includes(key)) return "#f43f5e";
  if (["contato", "kyc_pendente", "cadastro", "agendado"].includes(key)) return "#f59e0b";
  if (["proposta", "novo"].includes(key)) return "#2d95ff";
  return "#a1a1aa";
}

const LOST_KEYS = ["perdido", "risco"];

export default async function DashboardPage() {
  const scope = await getScope();

  let stats, niches, companies;
  try {
    [stats, niches, companies] = await Promise.all([
      getStats(scope.companyId, scope.nicheId),
      listNiches(),
      listCompanies(),
    ]);
  } catch (err) {
    console.error("[dashboard]", err);
    return <DbErrorPanel />;
  }

  const nicheById = new Map(niches.map((n) => [n.id, n]));
  const companyName = new Map(companies.map(({ company }) => [company.id, company.name]));
  const conversion = stats.total > 0 ? Math.round((stats.won / stats.total) * 100) : 0;

  const lost = stats.byStatus
    .filter((r) => LOST_KEYS.includes(r.status))
    .reduce((acc, r) => acc + r.value, 0);
  const inProgress = Math.max(0, stats.total - stats.won - lost);
  const leadBarMax = Math.max(lost, inProgress, stats.won, 1);

  /* "Por etapa": semicírculo proporcional ao total de leads */
  const byStatusDesc = [...stats.byStatus].sort((a, b) => b.value - a.value);
  const ARC = Math.PI * 80; // comprimento do semicírculo r=80
  let arcOffset = 0;
  const segments = byStatusDesc.map((r) => {
    const len = stats.total > 0 ? (r.value / stats.total) * ARC : 0;
    const seg = { ...r, len, offset: arcOffset };
    arcOffset += len;
    return seg;
  });

  /* Follow-ups resolvidos para o card escuro (carrossel no cliente) */
  const today = new Date().toISOString().slice(0, 10);
  const followUpItems: FollowUpItem[] = stats.followUps.slice(0, 5).map((lead) => {
    const due =
      typeof lead.metadata?.follow_up_at === "string" ? lead.metadata.follow_up_at.slice(0, 10) : "";
    const stages = nicheById.get(lead.nicheId)?.stages;
    return {
      id: lead.id,
      name: lead.name,
      contact: [lead.email, lead.phone].filter(Boolean).join(" · ") || "—",
      stageLabel: stageLabel(stages, lead.status),
      stageColor: stageColor(stages, lead.status),
      score: lead.score,
      companyName: companyName.get(lead.companyId) ?? "—",
      dueLabel: due ? due.split("-").reverse().join("/") : "—",
      overdue: due !== "" && due < today,
    };
  });

  const byNicheDesc = [...stats.byNiche].sort((a, b) => b.value - a.value);

  return (
    <div className="space-y-4">
      {/* Cabeçalho (mesma estrutura atual) */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <LayoutDashboard className="h-4 w-4" aria-hidden />
            </span>
            Dashboard
          </h1>
          <p className="mt-1 text-[13px] text-zinc-400">
            Visão geral dos leads por empresa e nicho
            {scope.companyId || scope.nicheId ? " (escopo do seletor do topo aplicado)" : ""}.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/leads/novo" className="btn-ghost-native">
            <Plus className="h-4 w-4" aria-hidden /> Novo lead
          </Link>
          <Link href="/pipeline" className="btn-primary-native">
            Abrir pipeline <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </div>

      {stats.total === 0 && (
        <div className="card-panel flex items-start gap-3 p-5 text-sm text-zinc-300">
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-blue-300" aria-hidden />
          <span>
            Nenhum lead ainda neste escopo. Crie um lead manualmente, importe pela API (
            <Link href="/integrations" className="font-medium text-blue-300 underline">
              ver exemplos
            </Link>
            ) ou rode o seed com leads de demonstração (<span className="font-mono">npm run db:migrate</span>).
          </span>
        </div>
      )}

      {/* Linha principal: Leads (azul) · Por etapa (índigo) · Follow-ups (escuro) */}
      <div className="grid gap-4 xl:grid-cols-[1.25fr_1.1fr_1fr]">
        {/* Leads */}
        <section className="relative flex min-h-[228px] flex-col overflow-hidden rounded-[20px] bg-gradient-to-br from-[#0068d8] via-[#0a84ff] to-[#2d6bff] p-5 text-white shadow-[0_8px_32px_rgba(10,80,200,0.35)]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold tracking-tight">Leads</h2>
              <p className="mt-0.5 text-xs text-white/85">Total no escopo atual</p>
            </div>
            <Link
              href="/leads"
              aria-label="Ver todos os leads"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/75 hover:text-[#0b1e3a]"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
            </Link>
          </div>

          <div className="mt-4 flex flex-1 items-end justify-between gap-3">
            <div>
              <b className="block text-[40px] leading-none font-bold tracking-tight tabular-nums">{stats.total}</b>
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold">
                <TrendingUp className="h-3 w-3" aria-hidden />
                {conversion}% convertidos
              </span>
            </div>
            {/* Barras proporcionais perdidos · em andamento · convertidos (valores na linha abaixo) */}
            <div className="hidden shrink-0 items-end gap-1.5 sm:flex" aria-hidden>
              {[
                { value: lost, dotted: true },
                { value: inProgress, striped: true },
                { value: stats.won, solid: true },
              ].map((bar, i) => (
                <div
                  key={i}
                  className="w-[38px] shrink-0 rounded-t-[10px]"
                  style={{
                    height: `${Math.max(16, Math.round((bar.value / leadBarMax) * 72))}px`,
                    ...(bar.dotted
                      ? {
                          backgroundImage: "radial-gradient(rgba(255,255,255,0.75) 1.6px, transparent 1.7px)",
                          backgroundSize: "9px 9px",
                        }
                      : bar.striped
                        ? {
                            background:
                              "repeating-linear-gradient(-48deg, rgba(4,18,46,0.85) 0 5px, transparent 5px 11px)",
                          }
                        : {
                            background:
                              "linear-gradient(to bottom, #04122e, rgba(4,18,46,0.35))",
                          }),
                  }}
                />
              ))}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-3 border-t border-white/20 pt-4">
            <div>
              <b className="block text-[20px] leading-none font-semibold tabular-nums">{lost}</b>
              <span className="mt-1.5 block text-[11px] font-medium whitespace-nowrap text-white/85">Perdidos</span>
            </div>
            <div>
              <b className="block text-[20px] leading-none font-semibold tabular-nums">{inProgress}</b>
              <span className="mt-1.5 block text-[11px] font-medium whitespace-nowrap text-white/85">Em andamento</span>
            </div>
            <div>
              <b className="block text-[20px] leading-none font-semibold tabular-nums">{followUpItems.length}</b>
              <span className="mt-1.5 block text-[11px] font-medium whitespace-nowrap text-white/85">Follow-ups</span>
            </div>
            <div>
              <b className="block text-[20px] leading-none font-semibold tabular-nums">{stats.won}</b>
              <span className="mt-1.5 block text-[11px] font-medium whitespace-nowrap text-white/85">Convertidos</span>
            </div>
          </div>
        </section>

        {/* Por etapa */}
        <section className="relative flex min-h-[228px] flex-col overflow-hidden rounded-[20px] bg-gradient-to-br from-[#6d68ff] via-[#5e5ce6] to-[#4b45d9] p-5 text-white shadow-[0_8px_32px_rgba(70,60,220,0.32)]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold tracking-tight">Por etapa</h2>
              <p className="mt-0.5 text-xs text-white/85">Distribuição no pipeline</p>
            </div>
            <Link
              href="/pipeline"
              aria-label="Abrir pipeline"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/75 hover:text-[#2320b8]"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
            </Link>
          </div>

          {byStatusDesc.length === 0 ? (
            <p className="mt-auto text-sm text-white/85">Sem dados de etapas neste escopo.</p>
          ) : (
            <div className="mt-4 flex flex-1 items-end justify-between gap-3">
              <ul className="w-[48%] space-y-2 text-xs font-semibold">
                {byStatusDesc.slice(0, 4).map((r) => (
                  <li key={r.status} className="flex items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: genericStageColor(r.status) }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">{genericStageLabel(r.status)}</span>
                    <span className="font-medium text-white/75 tabular-nums">{r.value}</span>
                    <span className="w-9 text-right font-medium text-white/55 tabular-nums">
                      {stats.total ? `${Math.round((r.value / stats.total) * 100)}%` : "—"}
                    </span>
                  </li>
                ))}
                {byStatusDesc.length > 4 && (
                  <li className="text-white/75">+{byStatusDesc.length - 4} outras etapas</li>
                )}
              </ul>

              <div className="relative w-[52%] max-w-[220px] shrink-0">
                <div className="absolute top-[56%] left-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-bold whitespace-nowrap text-[#2320b8] tabular-nums shadow-[0_10px_24px_rgba(20,15,90,0.35)]">
                  {stats.total} leads
                </div>
                <svg className="block w-full" viewBox="0 0 200 118" aria-hidden>
                  <path
                    d="M20 105 A80 80 0 0 1 180 105"
                    fill="none"
                    stroke="rgba(255,255,255,0.18)"
                    strokeWidth="26"
                  />
                  {segments.map((s) => (
                    <path
                      key={s.status}
                      d="M20 105 A80 80 0 0 1 180 105"
                      fill="none"
                      stroke={genericStageColor(s.status)}
                      strokeWidth="26"
                      strokeDasharray={`${Math.max(0, s.len - 1.5)} ${ARC}`}
                      strokeDashoffset={-s.offset}
                    />
                  ))}
                  <path d="M0 118 L200 118 L200 109 L0 109 Z" fill="#141a38" opacity="0.85" />
                </svg>
              </div>
            </div>
          )}
        </section>

        {/* Follow-ups de hoje */}
        <section className="rounded-[20px] border border-white/[0.07] bg-gradient-to-br from-[#1b2133] via-[#141824] to-[#10131e] p-5 shadow-[0_8px_32px_rgba(0,0,0,0.35)]">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-white">
                <CalendarClock className="h-4 w-4 text-[#64b5ff]" aria-hidden />
                Follow-ups de hoje
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">Retorno agendado para hoje ou atrasado</p>
            </div>
            <Link
              href="/leads"
              aria-label="Ver leads com follow-up"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.12] text-zinc-200 transition hover:bg-white/75 hover:text-[#141824]"
            >
              <ArrowUpRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>

          {followUpItems.length === 0 ? (
            <p className="rounded-2xl border border-white/[0.08] bg-white/[0.05] p-5 text-sm text-zinc-400">
              Nenhum follow-up pendente neste escopo.
            </p>
          ) : (
            <>
              <FollowUpFeatured items={followUpItems} />
              <p className="mt-3 text-[11px] text-zinc-500">
                {followUpItems.length} follow-up(s) vencido(s) ou para hoje neste escopo
              </p>
            </>
          )}
        </section>
      </div>

      {/* Integrações / API + Importar (atalhos dos módulos reais) */}
      <section className="card-panel grid items-center gap-4 p-5 sm:grid-cols-[260px_1fr_auto]">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <Plug2 className="h-4 w-4 text-[#64b5ff]" aria-hidden />
            Integrações / API
          </h2>
          <p className="mt-1.5 text-[13px] text-zinc-400">
            Receba leads pela API ou importe planilhas em{" "}
            <Link href="/import" className="font-medium text-blue-300 underline">
              Importar
            </Link>
            .
          </p>
          <div className="mt-4 flex" aria-hidden>
            <span className="grid h-[50px] w-[50px] place-items-center rounded-2xl border-2 border-[#232838] bg-[#0a84ff] text-xs font-bold text-white shadow-[0_6px_14px_rgba(0,0,0,0.4)]">
              API
            </span>
            <span className="-ml-2.5 grid h-[50px] w-[50px] place-items-center rounded-2xl border-2 border-[#232838] bg-[#5e5ce6] text-xs font-bold text-white shadow-[0_6px_14px_rgba(0,0,0,0.4)]">
              CSV
            </span>
            <span className="-ml-2.5 grid h-[50px] w-[50px] place-items-center rounded-2xl border-2 border-[#232838] bg-white/[0.07] text-[11px] font-semibold text-zinc-400">
              XLSX
            </span>
          </div>
        </div>

        <svg className="hidden h-[110px] w-full sm:block" viewBox="0 0 560 150" aria-hidden>
          <defs>
            <pattern id="dash-map-dots" width="11" height="11" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#ffffff" opacity="0.16" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="560" height="150" fill="url(#dash-map-dots)" />
          <path
            d="M55 78 C70 45 120 38 160 52 C200 66 205 100 165 114 C115 130 45 115 55 78 Z"
            fill="#0a84ff"
            opacity="0.85"
          />
          <path
            d="M415 118 C425 90 465 82 485 100 C500 114 490 138 460 142 C430 146 405 138 415 118 Z"
            fill="#5e5ce6"
            opacity="0.9"
          />
          <path
            d="M185 88 C245 70 300 78 345 92 C385 104 410 104 438 106"
            fill="none"
            stroke="#a1a1aa"
            strokeWidth="1.6"
            strokeDasharray="5 6"
          />
          <circle cx="185" cy="88" r="6" fill="#dceeff" stroke="#0a84ff" strokeWidth="2" />
          <circle cx="438" cy="106" r="6" fill="#e4e2ff" stroke="#5e5ce6" strokeWidth="2" />
          <rect x="252" y="56" width="92" height="28" rx="14" fill="#0a84ff" />
          <text
            x="298"
            y="74"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill="#ffffff"
            fontFamily="-apple-system, system-ui, sans-serif"
          >
            API → CRM
          </text>
        </svg>

        <Link
          href="/integrations"
          aria-label="Abrir Integrações / API"
          className="grid h-10 w-10 place-items-center self-start rounded-full border border-white/[0.09] bg-white/[0.06] text-zinc-300 transition hover:bg-white/[0.12] hover:text-white"
        >
          <ArrowUpRight className="h-4 w-4" aria-hidden />
        </Link>
      </section>

      {/* Leads recentes */}
      <section className="card-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Leads recentes</h2>
            <p className="text-xs text-zinc-500">Últimos registros criados neste escopo</p>
          </div>
          <Link href="/leads" className="btn-ghost-native min-h-9 px-3.5 text-[13px]">
            Ver todos <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-y border-white/[0.07] bg-white/[0.04] text-left text-[11px] tracking-wide text-zinc-400 uppercase">
                <th className="px-5 py-3 font-semibold">Lead</th>
                <th className="px-4 py-3 font-semibold">Contato</th>
                <th className="px-4 py-3 font-semibold">Empresa / Nicho</th>
                <th className="px-4 py-3 font-semibold">Etapa</th>
                <th className="px-4 py-3 font-semibold">Origem</th>
                <th className="px-4 py-3 font-semibold">Score</th>
                <th className="px-4 py-3 font-semibold">Atualizado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {stats.recent.map((lead) => (
                <tr key={lead.id} className="transition hover:bg-white/[0.04]">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-400/25 bg-blue-500/15 text-xs font-bold text-blue-200">
                        {initials(lead.name)}
                      </span>
                      <div className="min-w-0">
                        <Link
                          href={`/leads/${lead.id}`}
                          className="font-medium text-zinc-50 hover:text-blue-200 hover:underline"
                        >
                          {lead.name}
                        </Link>
                        <p className="text-xs text-zinc-500">CPF {maskCpf(lead.cpf)}</p>
                        {Array.isArray(lead.metadata?.tags) &&
                          (lead.metadata.tags as unknown[]).length > 0 && (
                            <p className="mt-1 flex flex-wrap gap-1">
                              {(lead.metadata.tags as unknown[]).slice(0, 3).map((t) => (
                                <span
                                  key={String(t)}
                                  className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300"
                                >
                                  {String(t)}
                                </span>
                              ))}
                            </p>
                          )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <p className="max-w-56 truncate">{lead.email ?? "—"}</p>
                    <p className="text-xs text-zinc-400">{lead.phone ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p>{companyName.get(lead.companyId) ?? "—"}</p>
                    <p className="text-xs text-zinc-400">{nicheById.get(lead.nicheId)?.name ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <StatusChip status={lead.status} stages={nicheById.get(lead.nicheId)?.stages} />
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{lead.source}</td>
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
                      <span className="font-semibold tabular-nums">{lead.score}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-zinc-400">{formatDate(lead.lastActivityAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/leads/${lead.id}`}
                      className="inline-flex items-center gap-1.5 font-medium text-blue-300 hover:text-blue-200 hover:underline"
                    >
                      <Eye className="h-4 w-4" aria-hidden /> Detalhes
                    </Link>
                  </td>
                </tr>
              ))}
              {stats.recent.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-zinc-400">
                    Sem leads recentes neste escopo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Por nicho + Atividade recente */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card-panel p-5">
          <h2 className="text-base font-semibold tracking-tight">Por nicho</h2>
          <p className="mt-0.5 text-xs text-zinc-500">Leads por nicho no escopo atual</p>
          <div className="mt-4 space-y-3">
            {byNicheDesc.map((row) => (
              <div key={row.nicheId} className="text-sm">
                <div className="mb-1 flex items-baseline justify-between gap-3">
                  <span className="font-medium">{row.name}</span>
                  <span className="text-zinc-400 tabular-nums">
                    {row.value}
                    <span className="ml-1.5 text-xs text-zinc-500">
                      {stats.total ? `${Math.round((row.value / stats.total) * 100)}%` : ""}
                    </span>
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#0a84ff] to-[#5e5ce6]"
                    style={{
                      width: `${stats.total ? Math.max(4, Math.round((row.value / stats.total) * 100)) : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {byNicheDesc.length === 0 && <p className="text-sm text-zinc-400">Sem dados.</p>}
          </div>
        </section>

        <section className="card-panel p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <History className="h-4 w-4 text-blue-300" aria-hidden /> Atividade recente
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">Últimos eventos nos leads deste escopo</p>
          <ul className="relative mt-4 space-y-3 before:absolute before:top-2 before:bottom-2 before:left-[3.5px] before:w-px before:bg-white/[0.08]">
            {stats.recentActivities.map((act) => (
              <li key={act.id} className="relative flex gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#0a84ff] ring-4 ring-white/[0.04]" aria-hidden />
                <div className="min-w-0">
                  <p className="truncate text-sm text-zinc-200">
                    {act.title}{" "}
                    <span className="text-zinc-500">·</span>{" "}
                    <Link href={`/leads/${act.leadId}`} className="font-medium text-blue-300 hover:underline">
                      {act.leadName}
                    </Link>
                  </p>
                  <p className="text-xs text-zinc-500">
                    {formatDateOnly(act.createdAt)} · {act.actor}
                  </p>
                </div>
              </li>
            ))}
            {stats.recentActivities.length === 0 && (
              <li className="text-sm text-zinc-400">Sem movimentação recente.</li>
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}
