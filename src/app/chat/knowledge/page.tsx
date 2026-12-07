import { KnowledgeManager } from "@/components/chat/knowledge-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatKnowledgePage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">IA &amp; Conhecimento</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para treinar a IA dela.</p>
      </div>
    );
  }
  return <KnowledgeManager companyId={scope.companyId} />;
}
