import { Trophy } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { ListsBoard } from "@/components/lists-board";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

/**
 * /listas — módulo de listas: ranking dos leads com mais movimentação
 * (depósitos, jogadas, valores, última atividade) sobre os campos mov_*
 * importados no metadata. Listas salvas + export CSV.
 */
export default async function ListasPage() {
  let companies: { id: string; name: string }[] = [];
  let scoped: string | null = null;
  try {
    const scope = await getScope();
    scoped = scope.companyId ?? null;
    companies = (await listCompanies()).map((c) => ({ id: c.company.id, name: c.company.name }));
  } catch (err) {
    console.error("[listas]", err);
    return <DbErrorPanel />;
  }
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Trophy className="h-4 w-4" aria-hidden />
          </span>
          Listas — Top de movimentação
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Os leads com mais depósito, jogada e volume — ranking na hora sobre os dados importados
          (<code className="rounded bg-white/[0.06] px-1">mov_*</code> no metadata). Salve visões como
          listas reutilizáveis e exporte em CSV.
        </p>
      </div>
      <ListsBoard initialCompanyId={scoped ?? companies[0]?.id ?? null} companies={companies} />
    </div>
  );
}