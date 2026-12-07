import Link from "next/link";
import { SquareKanban } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { PipelineBoard, type PipelineLead } from "@/components/pipeline-board";
import { DEFAULT_STAGES, type Stage } from "@/db/schema";
import { getScope } from "@/lib/scope";
import { listCompanies, listLeads, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const scope = await getScope();

  let leads, niches, companies;
  try {
    const [leadResult, nicheRows, companyRows] = await Promise.all([
      listLeads({ company_id: scope.companyId, niche_id: scope.nicheId, page: 1, limit: 200 }),
      listNiches(),
      listCompanies(),
    ]);
    leads = leadResult.items;
    niches = nicheRows;
    companies = companyRows;
  } catch (err) {
    console.error("[pipeline]", err);
    return <DbErrorPanel />;
  }

  const nicheById = new Map(niches.map((n) => [n.id, n]));
  const companyName = new Map(companies.map(({ company }) => [company.id, company.name]));

  let stages: Stage[];
  if (scope.nicheId) {
    stages = [...(nicheById.get(scope.nicheId)?.stages ?? DEFAULT_STAGES)];
  } else {
    // Sem nicho focado: uniao das etapas de todos os nichos (rotulos reais),
    // com as etapas padrao primeiro.
    const union = new Map<string, Stage>();
    for (const niche of niches) {
      for (const stage of niche.stages ?? []) {
        if (!union.has(stage.key)) union.set(stage.key, stage);
      }
    }
    const defaultKeys = new Set(DEFAULT_STAGES.map((s) => s.key));
    stages = [
      ...DEFAULT_STAGES.map((s) => union.get(s.key) ?? s),
      ...[...union.values()].filter((s) => !defaultKeys.has(s.key)),
    ];
  }
  // Etapas presentes nos leads fora dos funis viram colunas extras
  for (const lead of leads) {
    if (!stages.some((s) => s.key === lead.status)) {
      stages.push({ key: lead.status, label: lead.status, color: "#71717a" });
    }
  }

  const boardLeads: PipelineLead[] = leads.map((l) => ({
    id: l.id,
    name: l.name,
    email: l.email,
    phone: l.phone,
    score: l.score,
    source: l.source,
    status: l.status,
    companyName: companyName.get(l.companyId) ?? "—",
    nicheName: nicheById.get(l.nicheId)?.name ?? "—",
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <SquareKanban className="h-4 w-4" aria-hidden />
            </span>
            Pipeline
          </h1>
          <p className="mt-1 text-[13px] text-zinc-400">
            Arraste os cards para mudar a etapa. Use o seletor do topo para focar em uma empresa/nicho.
          </p>
        </div>
        <Link href="/leads" className="btn-ghost-native">Ver como tabela</Link>
      </div>

      {boardLeads.length === 0 ? (
        <div className="card-panel p-8 text-center text-sm text-zinc-400">
          Nenhum lead neste escopo.{" "}
          <Link href="/leads/novo" className="font-medium text-blue-300 underline">Criar o primeiro lead</Link>
        </div>
      ) : (
        <PipelineBoard stages={stages} leads={boardLeads} canEdit={scope.role !== "viewer"} />
      )}
    </div>
  );
}
