import { Gamepad2 } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { igamingPanel } from "@/lib/igaming/queries";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card-panel p-4">
      <p className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold text-zinc-50">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export default async function IgamingPage() {
  let data: Awaited<ReturnType<typeof igamingPanel>> | null = null;
  try {
    const { companyId: scoped } = await getScope();
    const companyId = scoped ?? (await listCompanies())[0]?.company.id ?? null;
    if (companyId) data = await igamingPanel(companyId);
  } catch (err) {
    console.error("[igaming]", err);
    return <DbErrorPanel />;
  }
  const o = data?.overview;
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300">
            <Gamepad2 className="h-4 w-4" aria-hidden />
          </span>
          iGaming — Engajamento &amp; Retenção
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          CRM automation (jornadas/regras/canais), gamificação, Bonus Engine, jackpots e IA sobre a base
          multi-tenant do CRM Multi. APIs em <code className="rounded bg-white/[0.06] px-1">/api/v1/igaming/*</code>;
          ingestão de eventos em <code className="rounded bg-white/[0.06] px-1">POST /api/v1/igaming/events</code> (idempotente por <code>event_id</code>).
        </p>
      </div>
      {!data || !o ? (
        <div className="card-panel p-6 text-sm text-zinc-400">
          Nenhuma empresa cadastrada ainda. Rode <code>npm run db:migrate</code> + <code>npm run db:seed-igaming</code>.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Jogadores" value={String(o.players)} hint={`${o.dau} ativos hoje · MAU ${o.mau_30d}`} />
            <Stat label="Eventos (24h / 7d)" value={`${fmt(o.events_24h)} / ${fmt(o.events_7d)}`} />
            <Stat label="GGR 30d" value={fmt(o.ggr_30d)} hint={`depósitos ${fmt(o.deposits_30d)}`} />
            <Stat label="Pontos em circulação" value={fmt(o.points_liability)} hint="passivo no ledger" />
            <Stat label="Bônus concedidos" value={`${o.bonuses.granted} · ${fmt(o.bonuses.granted_total)}`} hint={`${o.bonuses.completed} concluídos · ${o.bonuses.wagering} em wagering`} />
            <Stat label="Jackpots" value={fmt(o.jackpots.balance_total)} hint={`${o.jackpots.total} pools`} />
            <Stat label="Churn médio" value={o.ai.avg_churn_risk != null ? o.ai.avg_churn_risk.toFixed(2) : "—"} hint={`${o.ai.scored_players} jogadores com score`} />
            <Stat label="Mensagens" value={String(o.messages.total)} hint={Object.entries(o.messages.by_status).map(([k, v]) => `${k}: ${v}`).join(" · ") || "sem envios"} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="card-panel p-5">
              <h2 className="mb-3 text-base font-bold">Jornadas (CRM Automation)</h2>
              {data.journeys.length === 0 ? (
                <p className="text-sm text-zinc-400">Nenhuma jornada. Crie via <code>POST /api/v1/igaming/journeys</code> e publique com <code>/publish</code>.</p>
              ) : (
                <ul className="space-y-1.5 text-sm text-zinc-300">
                  {data.journeys.map((j) => (
                    <li key={j.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{j.name}</span>
                      <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-zinc-400">{j.status} · v{j.version}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card-panel p-5">
              <h2 className="mb-3 text-base font-bold">Torneios &amp; Jackpots</h2>
              {data.tournaments.length === 0 && data.jackpots.length === 0 ? (
                <p className="text-sm text-zinc-400">Nenhum torneio/jackpot. APIs: <code>/igaming/tournaments</code>, <code>/igaming/jackpots</code>.</p>
              ) : (
                <ul className="space-y-1.5 text-sm text-zinc-300">
                  {data.tournaments.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{t.name} <span className="text-zinc-500">({t.metric})</span></span>
                      <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-zinc-400">{t.status}</span>
                    </li>
                  ))}
                  {data.jackpots.map((j) => (
                    <li key={j.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{j.name} <span className="text-zinc-500">({j.tier})</span></span>
                      <span className="shrink-0 text-zinc-300">{fmt(Number(j.balance))} {j.currency}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="card-panel p-5">
            <h2 className="mb-3 text-base font-bold">Eventos recentes</h2>
            {data.events.length === 0 ? (
              <p className="text-sm text-zinc-400">Nenhum evento ingerido. Envie um <code>bet.placed</code> para <code>POST /api/v1/igaming/events</code> ou rode <code>npm run smoke:igaming</code>.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-zinc-300">
                  <thead className="text-[11px] uppercase tracking-wide text-zinc-500">
                    <tr><th className="py-1 pr-3">Evento</th><th className="py-1 pr-3">Jogador</th><th className="py-1">Quando</th></tr>
                  </thead>
                  <tbody>
                    {data.events.map((e) => (
                      <tr key={e.id} className="border-t border-white/[0.06]">
                        <td className="py-1.5 pr-3 font-mono text-[13px]">{e.type}</td>
                        <td className="py-1.5 pr-3">{e.player}</td>
                        <td className="py-1.5 text-zinc-500">{e.occurredAt.toLocaleString("pt-BR")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="text-xs text-zinc-500">
            Top jogadores por pontos: {o.top_players_by_points.map((p) => `${p.external_player_id} (${fmt(p.points)} pts, nv. ${p.level})`).join(" · ") || "—"}.
            Detalhes operacionais e limites (sem Kafka/WebSocket nativo) estão no README, seção “iGaming Engagement”.
          </p>
        </>
      )}
    </div>
  );
}
