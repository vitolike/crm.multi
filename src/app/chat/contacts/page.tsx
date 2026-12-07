import { ContactsManager } from "@/components/chat/contacts-manager";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

export default async function ChatContactsPage() {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Contatos</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para ver os contatos de chat dela.</p>
      </div>
    );
  }
  return <ContactsManager companyId={scope.companyId} />;
}
