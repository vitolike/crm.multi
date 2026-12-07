import { GrowthManager } from "@/components/chat/growth-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatGrowthPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Gatilhos de crescimento</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para gerenciar os gatilhos dela.</p>
      </div>
    );
  }
  return <GrowthManager companyId={scope.companyId} />;
}
