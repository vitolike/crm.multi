import { TagsManager } from "@/components/chat/tags-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatTagsPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Tags &amp; Automações</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para gerenciar tags.</p>
      </div>
    );
  }
  return <TagsManager companyId={scope.companyId} />;
}
