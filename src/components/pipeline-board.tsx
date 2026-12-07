"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chip, ChipLabel } from "@heroui/react";
import { GripVertical, Inbox, Search } from "lucide-react";
import type { Stage } from "@/db/schema";
import { updateLeadStatusAction } from "@/app/actions";

export interface PipelineLead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  score: number;
  source: string;
  status: string;
  companyName: string;
  nicheName: string;
}

interface PipelineBoardProps {
  stages: Stage[];
  leads: PipelineLead[];
  canEdit?: boolean;
}

export function PipelineBoard({ stages, leads: initialLeads, canEdit = true }: PipelineBoardProps) {
  const router = useRouter();
  const [leads, setLeads] = useState(initialLeads);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const visibleLeads = q
    ? leads.filter((l) =>
        [l.name, l.email, l.phone].some((v) => v?.toLowerCase().includes(q)),
      )
    : leads;

  async function dropOn(stageKey: string) {
    if (!dragId || !canEdit) return;
    const lead = leads.find((l) => l.id === dragId);
    setDragId(null);
    setOverStage(null);
    if (!lead || lead.status === stageKey) return;

    const previous = lead.status;
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, status: stageKey } : l)));
    setSavingId(lead.id);
    setError(null);
    const result = await updateLeadStatusAction(lead.id, stageKey);
    setSavingId(null);
    if (!result.ok) {
      setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, status: previous } : l)));
      setError(result.error ?? "Não foi possível mover o card.");
      return;
    }
    router.refresh();
  }

  return (
    <div>
      <div className="card-panel mb-4 flex flex-wrap items-center gap-2.5 p-3">
        <div className="relative min-w-[230px] max-w-sm flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar cards por nome, e-mail ou telefone…"
            className="field-input h-11 rounded-full !pl-9"
            aria-label="Filtrar cards do pipeline"
          />
        </div>
        <p className="ml-auto text-[13px] text-zinc-400" role="status">
          <span className="font-semibold text-zinc-100 tabular-nums">{visibleLeads.length}</span> de{" "}
          <span className="tabular-nums">{leads.length}</span> card(s) · {stages.length} etapa(s)
        </p>
      </div>
      {error && (
        <div className="mb-4 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</div>
      )}
      <div className="scroll-thin flex gap-4 overflow-x-auto pb-4">
        {stages.map((stage) => {
          const columnLeads = visibleLeads.filter((l) => l.status === stage.key);
          return (
            <section
              key={stage.key}
              onDragOver={(e) => {
                e.preventDefault();
                setOverStage(stage.key);
              }}
              onDragLeave={() => setOverStage(null)}
              onDrop={(e) => {
                e.preventDefault();
                void dropOn(stage.key);
              }}
              className={`w-72 shrink-0 rounded-2xl border border-[#1e2a44] bg-[#070d18] p-3 transition ${
                overStage === stage.key ? "!border-blue-500 ring-2 ring-blue-500/30" : ""
              }`}
              aria-label={stage.label}
            >
              <header className="mb-3 flex items-center justify-between px-1">
                <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: stage.color ?? "#71717a" }} />
                  {stage.label}
                </h3>
                <Chip color="default" variant="soft" size="sm">
                  <ChipLabel>{columnLeads.length}</ChipLabel>
                </Chip>
              </header>

              <div className="space-y-2">
                {columnLeads.map((lead) => (
                  <article
                    key={lead.id}
                    draggable={canEdit}
                    onDragStart={(e) => {
                      setDragId(lead.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", lead.id);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverStage(null);
                    }}
                    className={`cursor-grab rounded-xl border border-[#22345a] bg-[#111a2e] p-3 transition duration-200 hover:-translate-y-0.5 hover:border-blue-500/40 hover:bg-[#16233c] hover:shadow-[0_10px_24px_rgb(0_0_0/0.35)] active:cursor-grabbing ${
                      dragId === lead.id ? "opacity-50" : ""
                    } ${savingId === lead.id ? "animate-pulse" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/leads/${lead.id}`} className="text-sm font-semibold text-zinc-50 hover:text-blue-200 hover:underline">
                        {lead.name}
                      </Link>
                      <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-zinc-600" aria-hidden />
                    </div>
                    <p className="mt-1 truncate text-xs text-zinc-400">{lead.email ?? lead.phone ?? "—"}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                      <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 font-medium">{lead.nicheName}</span>
                      <span className="rounded-md bg-zinc-800 px-1.5 py-0.5">{lead.companyName}</span>
                      <span className="rounded-md bg-zinc-800 px-1.5 py-0.5">score {lead.score}</span>
                    </div>
                  </article>
                ))}
                {columnLeads.length === 0 && (
                  <p className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-zinc-700 px-3 py-6 text-center text-xs text-zinc-400">
                    <Inbox className="h-5 w-5 text-zinc-600" aria-hidden />
                    Arraste cards para cá
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <p className="text-xs text-zinc-400">
        {canEdit
          ? "Arraste um card entre colunas para mudar a etapa (salvo automaticamente)."
          : "Modo somente leitura: você pode acompanhar o funil, mas não mover cards."}
      </p>
    </div>
  );
}
