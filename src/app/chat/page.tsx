import { and, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { ArrowUpRight, Inbox, MessagesSquare, RadioTower, Send, Workflow, Zap } from "lucide-react";
import { db } from "@/db/client";
import { chatChannelConnections, chatConversations, leads } from "@/db/schema";
import { getChatAnalytics } from "@/lib/chat/analytics";
import { CHANNEL_LABELS } from "@/lib/chat/client";
import { getScope } from "@/lib/scope";
import { formatDateTime, KpiCard } from "@/components/chat/ui-bits";

export const dynamic = "force-dynamic";

export default async function ChatOverviewPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Chat &amp; Automação</h1>
        <p className="mt-2 max-w-xl text-sm text-zinc-400">
          Selecione uma empresa no topo para ver as conversas, fluxos e canais dela. O módulo de chat é por empresa (tenant).
        </p>
      </div>
    );
  }
  const companyId = scope.companyId;
  const [analytics, channels, hot] = await Promise.all([
    getChatAnalytics(companyId),
    db.select().from(chatChannelConnections).where(eq(chatChannelConnections.companyId, companyId)),
    db
      .select({ conv: chatConversations, lead: leads })
      .from(chatConversations)
      .leftJoin(leads, eq(chatConversations.leadId, leads.id))
      .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.priority, "high"), eq(chatConversations.status, "open")))
      .orderBy(desc(chatConversations.lastMessageAt))
      .limit(5),
  ]);

  const byChannel = new Map(channels.map((c) => [c.channel, c]));
  const channelStatus = (channel: string) =>
    channel === "web" ? "connected" : byChannel.get(channel)?.status ?? "disconnected";

  const shortcuts = [
    { href: "/chat/flows", label: "Fluxos", hint: "Monte automações no canvas 3D", icon: Workflow },
    { href: "/chat/inbox", label: "Inbox", hint: "Atenda todas as conversas", icon: Inbox },
    { href: "/chat/broadcasts", label: "Transmissões", hint: "Campanhas por segmento/tag", icon: Send },
    { href: "/chat/growth", label: "Gatilhos", hint: "Comentário→DM, stories, links ref", icon: Zap },
    { href: "/chat/channels", label: "Canais", hint: "Conecte WhatsApp, Instagram e mais", icon: RadioTower },
  ];

  return (
    <div>
      <div className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <MessagesSquare className="h-5 w-5 text-sky-300" aria-hidden /> Chat &amp; Automação
        </h1>
        <p className="text-sm text-zinc-400">Visão geral das conversas, contatos e canais da empresa selecionada.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard label="Conversas" value={analytics.conversations_total} hint={`${analytics.conversations_open} abertas`} />
        <KpiCard label="Prioridade alta" value={analytics.conversations_high_priority} hint="Aguardando atenção" />
        <KpiCard label="Contatos de chat" value={analytics.contacts_total} hint={`${analytics.contacts_active_30d} ativos (30d)`} />
        <KpiCard label="Fluxos ativos" value={analytics.flows_active} />
        <KpiCard label="Transmissões enviadas" value={analytics.broadcasts_sent} hint={`${analytics.broadcasts_delivered} entregues`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_360px]">
        <section className="card-panel p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-white">Conversas de prioridade alta</h2>
            <Link href="/chat/inbox?priority=high" className="inline-flex items-center gap-1 text-xs text-sky-300 hover:text-sky-200">
              Abrir inbox <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
          {hot.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">Nenhuma conversa de alta prioridade no momento. 🎉</p>
          ) : (
            <ul className="divide-y divide-white/[0.05]">
              {hot.map(({ conv, lead }) => (
                <li key={conv.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">{lead?.name || conv.channelUserId}</p>
                    <p className="truncate text-xs text-zinc-500">
                      {CHANNEL_LABELS[conv.channel] ?? conv.channel} · {lead?.email || lead?.phone || "—"} · {formatDateTime(conv.lastMessageAt)}
                    </p>
                  </div>
                  <Link href="/chat/inbox" className="btn-ghost-native min-h-8 px-3 text-[11px]">
                    Responder
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card-panel p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-white">Canais</h2>
          <ul className="space-y-2">
            {Object.entries(CHANNEL_LABELS).map(([channel, label]) => {
              const st = channelStatus(channel);
              const connected = st === "connected";
              return (
                <li key={channel} className="flex items-center gap-2.5 rounded-[10px] border border-white/[0.06] bg-white/[0.03] px-3 py-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? "bg-emerald-400" : "bg-zinc-600"}`} aria-hidden />
                  <span className="text-sm text-zinc-200">{label}</span>
                  <span className="ml-auto text-[11px] text-zinc-500">{connected ? "Conectado" : "Não conectado"}</span>
                </li>
              );
            })}
          </ul>
          <Link href="/chat/channels" className="btn-ghost-native mt-4 min-h-9 w-full text-xs">
            Gerenciar canais
          </Link>
        </section>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {shortcuts.map(({ href, label, hint, icon: Icon }) => (
          <Link key={href} href={href} className="card-panel group p-4 transition hover:border-sky-400/40">
            <div className="flex items-center justify-between">
              <Icon className="h-5 w-5 text-sky-300" aria-hidden />
              <ArrowUpRight className="h-4 w-4 text-zinc-600 transition group-hover:text-sky-300" aria-hidden />
            </div>
            <p className="mt-2 text-sm font-semibold text-white">{label}</p>
            <p className="text-xs text-zinc-500">{hint}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
