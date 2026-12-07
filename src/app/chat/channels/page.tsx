import { ChannelsManager } from "@/components/chat/channels-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatChannelsPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Canais</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para conectar canais.</p>
      </div>
    );
  }
  return <ChannelsManager companyId={scope.companyId} />;
}
