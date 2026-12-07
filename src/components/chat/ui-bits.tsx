"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { CHANNEL_LABELS } from "@/lib/chat/client";

export function Panel({ title, subtitle, children, className = "" }: { title?: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card-panel p-5 ${className}`}>
      {(title || subtitle) && (
        <div className="mb-4">
          {title && <h2 className="text-[15px] font-semibold text-white">{title}</h2>}
          {subtitle && <p className="mt-0.5 text-[13px] text-zinc-400">{subtitle}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

export function KpiCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card-panel p-4">
      <p className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-white">{value}</p>
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-[14px] border border-dashed border-white/10 bg-white/[0.02] px-4 py-10 text-center">
      <p className="text-sm font-medium text-zinc-200">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-md text-[13px] text-zinc-500">{hint}</p>}
    </div>
  );
}

export function Loading({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-8 text-sm text-zinc-400">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="mb-4 rounded-[12px] border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert">
      {message}
    </div>
  );
}

export function ChannelBadge({ channel }: { channel: string | null | undefined }) {
  if (!channel) return <span className="text-zinc-500">—</span>;
  return (
    <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
      {CHANNEL_LABELS[channel] ?? channel}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, string> = {
    high: "border-red-400/40 bg-red-500/15 text-red-200",
    normal: "border-white/10 bg-white/[0.06] text-zinc-300",
    low: "border-white/[0.06] bg-white/[0.03] text-zinc-500",
  };
  const labels: Record<string, string> = { high: "Alta", normal: "Normal", low: "Baixa" };
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${styles[priority] ?? styles.normal}`}>
      {labels[priority] ?? priority}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    open: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    closed: "border-white/10 bg-white/[0.06] text-zinc-400",
    active: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    completed: "border-sky-400/40 bg-sky-500/15 text-sky-200",
    sent: "border-sky-400/40 bg-sky-500/15 text-sky-200",
    scheduled: "border-amber-400/40 bg-amber-500/15 text-amber-200",
    draft: "border-white/10 bg-white/[0.06] text-zinc-300",
    sending: "border-violet-400/40 bg-violet-500/15 text-violet-200",
    failed: "border-red-400/40 bg-red-500/15 text-red-200",
    connected: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    disconnected: "border-white/10 bg-white/[0.06] text-zinc-400",
  };
  const labels: Record<string, string> = {
    open: "Aberta",
    closed: "Fechada",
    active: "Ativa",
    completed: "Concluída",
    sent: "Enviada",
    scheduled: "Agendada",
    draft: "Rascunho",
    sending: "Enviando",
    failed: "Falhou",
    connected: "Conectado",
    disconnected: "Desconectado",
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${styles[status] ?? styles.draft}`}>
      {labels[status] ?? status}
    </span>
  );
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
