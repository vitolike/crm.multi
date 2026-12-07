import { Inbox } from "@/components/chat/inbox";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatInboxPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Inbox</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para ver as conversas dela.</p>
      </div>
    );
  }
  return <Inbox companyId={scope.companyId} />;
}
