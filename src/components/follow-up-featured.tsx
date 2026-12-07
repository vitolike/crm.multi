"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Clock, Pin } from "lucide-react";
import { initials } from "@/lib/format";

export interface FollowUpItem {
  id: string;
  name: string;
  contact: string;
  stageLabel: string;
  stageColor: string;
  score: number;
  companyName: string;
  dueLabel: string;
  overdue: boolean;
}

/**
 * Card escuro "Follow-ups de hoje" do Dashboard: destaca um lead por vez
 * (carrossel por pontos). Recebe os follow-ups já resolvidos no servidor.
 */
export function FollowUpFeatured({ items }: { items: FollowUpItem[] }) {
  const [index, setIndex] = useState(0);
  const [pinned, setPinned] = useState<Record<string, boolean>>({});
  const item = items[index];
  if (!item) return null;

  return (
    <div>
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.06] p-5">
        <button
          type="button"
          onClick={() => setPinned((p) => ({ ...p, [item.id]: !p[item.id] }))}
          aria-label={pinned[item.id] ? "Desafixar follow-up" : "Fixar follow-up"}
          aria-pressed={Boolean(pinned[item.id])}
          className={`absolute top-3 right-3 grid h-8 w-8 place-items-center rounded-full transition active:scale-95 ${
            pinned[item.id]
              ? "bg-[#0a84ff] text-white"
              : "bg-white/[0.12] text-zinc-300 hover:bg-white/[0.2] hover:text-white"
          }`}
        >
          <Pin className="h-4 w-4" aria-hidden />
        </button>

        <div className="flex items-center gap-4">
          <span
            aria-hidden
            className="grid h-[84px] w-[84px] shrink-0 place-items-center rounded-full text-[26px] font-bold text-white shadow-[inset_0_0_0_6px_rgba(8,10,18,0.65),0_16px_30px_rgba(0,0,0,0.5)]"
            style={{
              background:
                "conic-gradient(from 210deg, #0a84ff, #5e5ce6, #30b0c7, #0a84ff)",
            }}
          >
            {initials(item.name)}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
              item.overdue
                ? "border-rose-400/35 bg-rose-400/15 text-rose-300"
                : "border-sky-300/30 bg-sky-400/15 text-sky-200"
            }`}
          >
            <Clock className="h-3 w-3" aria-hidden />
            {item.overdue ? "Atrasado" : "Hoje"} · {item.dueLabel}
          </span>
        </div>

        <Link
          href={`/leads/${item.id}`}
          className="mt-3 block text-lg font-semibold tracking-tight text-white hover:text-[#64b5ff] hover:underline"
        >
          {item.name}
        </Link>
        <p className="mt-0.5 truncate text-xs text-zinc-400">{item.contact}</p>

        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: item.stageColor }}
              aria-hidden
            />
            Etapa <b className="font-semibold text-white">{item.stageLabel}</b>
          </span>
          <span>
            Score <b className="font-semibold text-white tabular-nums">{item.score}</b>
          </span>
          <span>
            Empresa <b className="font-semibold text-white">{item.companyName}</b>
          </span>
        </div>

        <Link
          href={`/leads/${item.id}`}
          aria-label={`Abrir lead de ${item.name}`}
          className="absolute right-4 bottom-4 grid h-11 w-12 place-items-center rounded-xl bg-[#0a84ff] text-white transition hover:bg-[#2d95ff] hover:shadow-[0_10px_22px_rgba(10,132,255,0.4)] active:scale-95"
        >
          <ArrowUpRight className="h-5 w-5" aria-hidden />
        </Link>
      </div>

      {items.length > 1 && (
        <div className="mt-3 flex justify-center gap-2" role="tablist" aria-label="Follow-ups">
          {items.map((it, i) => (
            <button
              key={it.id}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Follow-up de ${it.name}`}
              onClick={() => setIndex(i)}
              className={`h-1.5 rounded-full transition-all ${
                i === index ? "w-7 bg-white" : "w-3 bg-white/25 hover:bg-white/50"
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
