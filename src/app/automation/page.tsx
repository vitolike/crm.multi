import { Workflow } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { AutomationPanel } from "@/components/cx/automation-panel";
import { listCxAutomation } from "@/lib/cx/queries";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function AutomationPage() {
  let companyId: string | null = null;
  let data = { rules: [], workflows: [], approvals: [], segments: [] } as Awaited<ReturnType<typeof listCxAutomation>>;
  try {
    const { companyId: scoped } = await getScope();
    companyId = scoped ?? (await listCompanies())[0]?.company.id ?? null;
    if (companyId) data = await listCxAutomation(companyId);
  } catch (err) {
    console.error("[automation]", err);
    return <DbErrorPanel />;
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Workflow className="h-4 w-4" aria-hidden />
          </span>
          Automação e roteamento
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Regras DSL, workflows (retry/DLQ), aprovações multinível e filas/agentes. Autoatendimento e fluxos de conversa ficam no módulo de chat existente.
        </p>
        {data.workflows.length > 0 && (
          <p className="mt-1 text-sm text-zinc-500">Workflows cadastrados: {data.workflows.map((w) => w.name).join(", ")}</p>
        )}
      </div>
      {companyId ? (
        <AutomationPanel
          companyId={companyId}
          rules={data.rules.map((r) => ({ id: r.id, name: r.name, condition: r.condition, actions: (r.actions ?? {}) as Record<string, unknown>, priority: r.priority, is_active: r.isActive }))}
          approvals={data.approvals.map((a) => ({ id: a.id, subject_type: a.subjectType, subject_id: a.subjectId, status: a.status, current_level: a.currentLevel, approvers: a.approvers ?? [] }))}
        />
      ) : (
        <div className="card-panel p-6 text-sm text-zinc-400">Nenhuma empresa cadastrada ainda.</div>
      )}
    </div>
  );
}
