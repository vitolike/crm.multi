import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatFlows } from "@/db/schema";
import { FlowBuilder } from "@/components/chat/flow-builder";
import { flowToApi } from "@/lib/chat/serializers";
import type { ApiFlow } from "@/lib/chat/client";
import { getScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export default async function ChatFlowBuilderPage({ params }: Params) {
  const scope = await getScope();
  if (!scope.companyId) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Flow Builder</h1>
        <p className="mt-2 text-sm text-zinc-400">Selecione uma empresa no topo para editar fluxos.</p>
      </div>
    );
  }
  const { id } = await params;
  if (id === "novo") {
    return <FlowBuilder companyId={scope.companyId} flowId={null} initial={null} />;
  }
  const [flow] = await db
    .select()
    .from(chatFlows)
    .where(and(eq(chatFlows.id, id), eq(chatFlows.companyId, scope.companyId)))
    .limit(1);
  if (!flow) {
    return (
      <div className="card-panel p-6">
        <h1 className="text-lg font-semibold text-white">Fluxo não encontrado</h1>
        <p className="mt-2 text-sm text-zinc-400">Este fluxo não existe nesta empresa (ou foi excluído).</p>
      </div>
    );
  }
  return (
    <FlowBuilder
      companyId={scope.companyId}
      flowId={flow.id}
      initial={flowToApi(flow) as unknown as ApiFlow}
    />
  );
}
