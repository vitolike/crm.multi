import { FlowsManager } from "@/components/chat/flows-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatFlowsPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Fluxos</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para gerenciar os fluxos dela.</p>
      </div>
    );
  }
  return <FlowsManager companyId={scope.companyId} />;
}
