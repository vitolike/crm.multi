"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  MessageSquareText,
  Phone,
  PhoneCall,
  Plug2,
  Search,
  Send,
  Share2,
  SlidersHorizontal,
  Workflow,
  XCircle,
} from "lucide-react";
import {
  CHANNEL_LABELS,
  INTEGRATION_CHANNELS,
  STATUS_LABELS,
  type IntegrationChannel,
  type IntegrationStatus,
} from "@/lib/integrations/registry";

/** Item serializável vindo do servidor (sem o provider completo desnecessário). */
export interface CatalogCardData {
  providerId: string;
  name: string;
  channel: IntegrationChannel;
  initials: string;
  color: string;
  shortDescription: string;
  aliases: string[];
  docsUrl: string;
  status: IntegrationStatus;
  source: "company" | "env" | null;
  detail: string | null;
  lastValidatedAt: string | null;
  lastError: string | null;
}

const CHANNEL_ICONS: Record<IntegrationChannel, typeof Mail> = {
  email: Mail,
  sms: MessageSquareText,
  whatsapp: Phone,
  telegram: Send,
  voice: PhoneCall,
  ai: Bot,
  social: Share2,
  automation: Workflow,
};

const STATUS_STYLES: Record<IntegrationStatus, { pill: string; icon: typeof Plug2; action: string }> = {
  not_connected: {
    pill: "border-white/10 bg-white/[0.04] text-zinc-300",
    icon: Plug2,
    action: "Conectar",
  },
  connected: {
    pill: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    icon: CheckCircle2,
    action: "Gerenciar",
  },
  error: {
    pill: "border-red-400/30 bg-red-400/10 text-red-300",
    icon: XCircle,
    action: "Reconectar",
  },
  configuring: {
    pill: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    icon: Loader2,
    action: "Continuar configuração",
  },
};

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString("pt-BR");
}

export function IntegrationsCatalog({
  items,
  companyId,
  companyName,
  canManage,
}: {
  items: CatalogCardData[];
  companyId: string | null;
  companyName: string | null;
  canManage: boolean;
}) {
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<IntegrationChannel | "all">("all");
  const [status, setStatus] = useState<IntegrationStatus | "all">("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (channel !== "all" && item.channel !== channel) return false;
      if (status !== "all" && item.status !== status) return false;
      if (q) {
        const haystack = [item.name, item.providerId, CHANNEL_LABELS[item.channel], item.shortDescription, ...item.aliases]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, query, channel, status]);

  const connectedCount = items.filter((i) => i.status === "connected").length;
  const channelChips: { value: IntegrationChannel | "all"; label: string }[] = [
    { value: "all", label: "Todos" },
    ...INTEGRATION_CHANNELS.map((c) => ({ value: c as IntegrationChannel | "all", label: CHANNEL_LABELS[c] })),
  ];

  return (
    <section aria-label="Catálogo de integrações" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-400">
        <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1">
          <strong className="text-zinc-100 tabular-nums">{connectedCount}</strong> conectada(s)
          {companyName ? (
            <> · empresa <strong className="text-zinc-100">{companyName}</strong></>
          ) : (
            <> · status global via .env (selecione uma empresa no topo para status por empresa)</>
          )}
        </span>
        <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1">
          {items.length} provedor(es) no catálogo
        </span>
      </div>

      {/* Busca + filtros */}
      <div className="card-panel flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Buscar provedor</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome… (ex.: Resend, Twilio, WhatsApp)"
            className="field-input h-9 min-h-9 rounded-full !pl-9 text-[13px]"
            aria-label="Buscar provedor de integração"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por canal">
          {channelChips.map((chip) => (
            <button
              key={chip.value}
              type="button"
              onClick={() => setChannel(chip.value)}
              aria-pressed={channel === chip.value}
              className={`min-h-9 rounded-full px-3 py-1.5 text-sm font-medium transition ${
                channel === chip.value
                  ? "bg-[#0a84ff] text-white"
                  : "border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.10]"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-400">
          <SlidersHorizontal className="h-4 w-4 text-zinc-500" aria-hidden />
          <span className="sr-only">Filtrar por status</span>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as IntegrationStatus | "all")}
            className="field-input h-9 min-h-9 w-auto cursor-pointer rounded-full !py-1.5 text-[13px] [&>option]:text-zinc-900"
            aria-label="Filtrar por status"
          >
            <option value="all">Todos os status</option>
            <option value="not_connected">{STATUS_LABELS.not_connected}</option>
            <option value="connected">{STATUS_LABELS.connected}</option>
            <option value="error">{STATUS_LABELS.error}</option>
            <option value="configuring">{STATUS_LABELS.configuring}</option>
          </select>
        </label>
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="card-panel p-8 text-center text-sm text-zinc-400">
          Nenhum provedor encontrado com esses filtros.{" "}
          <button
            type="button"
            className="font-medium text-blue-300 underline"
            onClick={() => {
              setQuery("");
              setChannel("all");
              setStatus("all");
            }}
          >
            Limpar busca e filtros
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((item) => {
            const style = STATUS_STYLES[item.status];
            const StatusIcon = style.icon;
            const ChannelIcon = CHANNEL_ICONS[item.channel];
            const validatedAt = formatDateTime(item.lastValidatedAt);
            const href = companyId
              ? `/integrations/${item.providerId}?company_id=${companyId}`
              : `/integrations/${item.providerId}`;
            return (
              <article key={item.providerId} className="card-panel flex flex-col p-5">
                <div className="flex items-start gap-3">
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold text-white"
                    style={{ backgroundColor: item.color }}
                    aria-hidden
                  >
                    {item.initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-bold text-zinc-50">{item.name}</h3>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-zinc-400">
                      <ChannelIcon className="h-3.5 w-3.5 text-blue-300" aria-hidden />
                      {CHANNEL_LABELS[item.channel]}
                    </p>
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${style.pill}`}>
                    <StatusIcon className={`h-3.5 w-3.5 ${item.status === "configuring" ? "animate-spin" : ""}`} aria-hidden />
                    {STATUS_LABELS[item.status]}
                  </span>
                </div>

                <p className="mt-3 line-clamp-2 min-h-10 text-sm text-zinc-300">{item.shortDescription}</p>

                <div className="mt-2 min-h-5 text-xs">
                  {item.status === "error" && item.lastError ? (
                    <p className="line-clamp-2 text-red-300" title={item.lastError ?? undefined}>
                      <AlertTriangle className="mr-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden />
                      {item.lastError}
                    </p>
                  ) : item.detail ? (
                    <p className="text-zinc-500">
                      {item.detail}
                      {validatedAt && item.source === "company" ? ` · validada em ${validatedAt}` : ""}
                    </p>
                  ) : null}
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-white/[0.06] pt-4">
                  {canManage ? (
                    <Link href={href} className="btn-primary-native min-h-10 px-4 text-sm">
                      {style.action} <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  ) : (
                    <span className="text-xs text-zinc-500" title="Somente administradores e operadores configuram integrações">
                      Somente admin/operador
                    </span>
                  )}
                  <a
                    href={item.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-ghost-native min-h-10 px-3 text-sm"
                    aria-label={`Documentação de ${item.name} (abre em nova guia)`}
                  >
                    Docs <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
