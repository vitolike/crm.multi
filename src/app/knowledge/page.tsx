import { BookOpen } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { KnowledgePanel } from "@/components/cx/knowledge-panel";
import { listCxArticles } from "@/lib/cx/queries";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  let companyId: string | null = null;
  let articles: Awaited<ReturnType<typeof listCxArticles>> = [];
  try {
    const { companyId: scoped } = await getScope();
    companyId = scoped ?? (await listCompanies())[0]?.company.id ?? null;
    if (companyId) articles = await listCxArticles(companyId);
  } catch (err) {
    console.error("[knowledge]", err);
    return <DbErrorPanel />;
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-500/30 bg-violet-500/10 text-violet-300">
            <BookOpen className="h-4 w-4" aria-hidden />
          </span>
          Conhecimento
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Artigos versionados com busca híbrida (vetor + BM25), feedback e publicação. A mesma KB alimenta o bot de IA e as sugestões no ticket.
        </p>
      </div>
      {companyId ? (
        <KnowledgePanel
          companyId={companyId}
          initial={articles.map((a) => ({
            id: a.id, title: a.title, status: a.status, version: a.version,
            views: a.views, helpful: a.helpful, not_helpful: a.notHelpful, tags: a.tags ?? [],
          }))}
        />
      ) : (
        <div className="card-panel p-6 text-sm text-zinc-400">Nenhuma empresa cadastrada ainda.</div>
      )}
    </div>
  );
}
