import { BarChart3 } from "lucide-react";
import { getChatAnalytics } from "@/lib/chat/analytics";
import { CHANNEL_LABELS } from "@/lib/chat/client";
import { getScope } from "@/lib/scope";
import { KpiCard, Panel } from "@/components/chat/ui-bits";

export const dynamic = "force-dynamic";

export default async function ChatAnalyticsPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Chat Analytics</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para ver as métricas de chat dela.</p>
      </div>
    );
  }
  const a = await getChatAnalytics(scope.companyId);
  const maxSeries = Math.max(1, ...a.messages_series.map((s) => s.users + s.bots));
  const maxChannel = Math.max(1, ...a.by_channel.map((c) => c.conversations));
  const maxFlow = Math.max(1, ...a.top_flows.map((f) => f.conversations));

  return (
    <div>
      <div className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <BarChart3 className="h-5 w-5 text-sky-300" aria-hidden /> Chat Analytics
        </h1>
        <p className="text-sm text-zinc-400">Volume de conversas, contatos e desempenho dos fluxos.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Conversas" value={a.conversations_total} hint={`${a.conversations_open} abertas`} />
        <KpiCard label="Contatos de chat" value={a.contacts_total} hint={`${a.contacts_active_30d} ativos (30d)`} />
        <KpiCard label="Fluxos ativos" value={a.flows_active} />
        <KpiCard label="Entregas (broadcasts)" value={a.broadcasts_delivered} hint={`de ${a.broadcasts_recipients} destinatários`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Panel title="Mensagens — últimos 14 dias" subtitle="Usuário × bot/agente por dia">
          {a.messages_series.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">Sem mensagens no período.</p>
          ) : (
            <div className="flex h-44 items-end gap-1.5">
              {a.messages_series.map((s) => {
                const total = s.users + s.bots;
                const h = Math.max(3, Math.round((total / maxSeries) * 100));
                const botPct = total ? Math.round((s.bots / total) * 100) : 0;
                return (
                  <div key={s.day} className="group flex min-w-0 flex-1 flex-col items-center gap-1" title={`${s.day}: ${s.users} do usuário, ${s.bots} do bot`}>
                    <div className="flex h-36 w-full items-end overflow-hidden rounded-t-[6px] bg-white/[0.04]">
                      <div className="flex w-full flex-col-reverse" style={{ height: `${h}%` }}>
                        <div className="bg-sky-500/80" style={{ height: `${botPct}%` }} />
                        <div className="flex-1 bg-zinc-500/70" />
                      </div>
                    </div>
                    <span className="text-[9px] text-zinc-600">{s.day.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex gap-4 text-[11px] text-zinc-500">
            <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-zinc-500/70" />Usuário</span>
            <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-sky-500/80" />Bot/agente</span>
          </div>
        </Panel>

        <Panel title="Conversas por canal">
          {a.by_channel.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">Sem conversas ainda.</p>
          ) : (
            <ul className="space-y-2.5">
              {a.by_channel.map((c) => (
                <li key={c.channel}>
                  <div className="mb-1 flex justify-between text-[13px]">
                    <span className="text-zinc-200">{CHANNEL_LABELS[c.channel] ?? c.channel}</span>
                    <span className="text-zinc-400">{c.conversations}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="h-full rounded-full bg-sky-500/80" style={{ width: `${Math.round((c.conversations / maxChannel) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="mt-4">
        <Panel title="Fluxos mais usados" subtitle="Conversas iniciadas/continuadas por fluxo">
          {a.top_flows.length === 0 ? (
            <p className="py-4 text-sm text-zinc-500">Nenhum fluxo executado ainda.</p>
          ) : (
            <ul className="space-y-2.5">
              {a.top_flows.map((f) => (
                <li key={f.id}>
                  <div className="mb-1 flex justify-between text-[13px]">
                    <span className="truncate text-zinc-200">{f.name}</span>
                    <span className="text-zinc-400">{f.conversations}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="h-full rounded-full bg-fuchsia-500/70" style={{ width: `${Math.round((f.conversations / maxFlow) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
