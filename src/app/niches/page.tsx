import { Layers, Pencil, Route, Target, Trash2 } from "lucide-react";
import { deleteNicheAction } from "@/app/actions";
import { DbErrorPanel } from "@/components/db-error";
import { NicheForm } from "@/components/niche-form";
import { getScope } from "@/lib/scope";
import { getStats, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function NichesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const { role } = await getScope();
  const isAdmin = role === "admin";
  const notice = sp.created ? "Nicho criado." : sp.updated ? "Nicho atualizado." : null;
  const errorParam = typeof sp.error === "string" ? sp.error : null;

  let niches, stats;
  try {
    [niches, stats] = await Promise.all([listNiches(), getStats()]);
  } catch (err) {
    console.error("[niches]", err);
    return <DbErrorPanel />;
  }
  const leadsByNiche = new Map(stats.byNiche.map((r) => [r.nicheId, r.value]));

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
            <Target className="h-5 w-5" aria-hidden />
          </span>
          Nichos
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Cada nicho tem funil (etapas) e campos customizáveis próprios, salvos no <span className="font-mono">metadata</span> do lead.
        </p>
      </div>

      {notice && <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-300">{notice}</div>}
      {errorParam && <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>}

      {isAdmin && (
        <section className="card-panel p-5 sm:p-6">
          <h2 className="mb-4 text-base font-bold">Novo nicho</h2>
          <NicheForm />
        </section>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {niches.map((niche) => (
          <article key={niche.id} className="card-panel p-5">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-bold">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: niche.color }} aria-hidden />
                  {niche.name}
                  {!niche.isActive && (
                    <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[11px] font-medium text-zinc-400">inativo</span>
                  )}
                </h3>
                <p className="font-mono text-xs text-zinc-400">{niche.slug}</p>
              </div>
              <span className="text-xs text-zinc-400">{leadsByNiche.get(niche.id) ?? 0} lead(s)</span>
            </header>

            {niche.description && <p className="mt-2 text-sm text-zinc-300">{niche.description}</p>}

            <p className="mt-3 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">
              <Route className="h-3.5 w-3.5 text-amber-400" aria-hidden /> Funil
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(niche.stages ?? []).map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color ?? "#71717a" }} aria-hidden />
                  {s.label}
                </span>
              ))}
            </div>

            {(niche.customFields ?? []).length > 0 && (
              <p className="mt-3 text-xs text-zinc-400">
                Campos: {(niche.customFields ?? []).map((f) => `${f.label} (${f.type})`).join(" · ")}
              </p>
            )}

            {isAdmin && (
            <details className="mt-4 border-t border-zinc-800 pt-3">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-amber-300">
                <Pencil className="h-4 w-4" aria-hidden /> Editar / excluir
              </summary>
              <div className="mt-4">
                <NicheForm initial={niche} />
                <form action={deleteNicheAction} className="mt-4 flex items-center gap-3 border-t border-zinc-800 pt-4">
                  <input type="hidden" name="niche_id" value={niche.id} />
                  <button type="submit" className="btn-danger-native">
                    <Trash2 className="h-4 w-4" aria-hidden /> Excluir nicho
                  </button>
                  <span className="text-xs text-zinc-400">Bloqueado se houver leads vinculados.</span>
                </form>
              </div>
            </details>
            )}
          </article>
        ))}
      </div>

      {niches.length === 0 && (
        <div className="card-panel flex flex-col items-center gap-2 p-6 text-center text-sm text-zinc-400">
          <Layers className="h-8 w-8 text-zinc-600" aria-hidden />
          <span>Nenhum nicho cadastrado. Crie acima ou rode <span className="font-mono">npm run db:migrate</span> (seed iGaming).</span>
        </div>
      )}
    </div>
  );
}
