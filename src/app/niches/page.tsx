import { Pencil, Trash2 } from "lucide-react";
import { deleteNicheAction } from "@/app/actions";
import { DbErrorPanel } from "@/components/db-error";
import { NicheForm } from "@/components/niche-form";
import { getStats, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function NichesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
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
        <h1 className="text-2xl font-bold tracking-tight">Nichos</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Cada nicho tem funil (etapas) e campos customizáveis próprios, salvos no <span className="font-mono">metadata</span> do lead.
        </p>
      </div>

      {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      {errorParam && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorParam}</div>}

      <section className="card-panel p-5 sm:p-6">
        <h2 className="mb-4 text-base font-bold">Novo nicho</h2>
        <NicheForm />
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {niches.map((niche) => (
          <article key={niche.id} className="card-panel p-5">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-bold">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: niche.color }} aria-hidden />
                  {niche.name}
                  {!niche.isActive && (
                    <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500">inativo</span>
                  )}
                </h3>
                <p className="font-mono text-xs text-zinc-400">{niche.slug}</p>
              </div>
              <span className="text-xs text-zinc-500">{leadsByNiche.get(niche.id) ?? 0} lead(s)</span>
            </header>

            {niche.description && <p className="mt-2 text-sm text-zinc-600">{niche.description}</p>}

            <div className="mt-3 flex flex-wrap gap-1.5">
              {(niche.stages ?? []).map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color ?? "#71717a" }} aria-hidden />
                  {s.label}
                </span>
              ))}
            </div>

            {(niche.customFields ?? []).length > 0 && (
              <p className="mt-3 text-xs text-zinc-500">
                Campos: {(niche.customFields ?? []).map((f) => `${f.label} (${f.type})`).join(" · ")}
              </p>
            )}

            <details className="mt-4 border-t border-zinc-100 pt-3">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-blue-700">
                <Pencil className="h-4 w-4" aria-hidden /> Editar / excluir
              </summary>
              <div className="mt-4">
                <NicheForm initial={niche} />
                <form action={deleteNicheAction} className="mt-4 flex items-center gap-3 border-t border-zinc-100 pt-4">
                  <input type="hidden" name="niche_id" value={niche.id} />
                  <button type="submit" className="btn-danger-native">
                    <Trash2 className="h-4 w-4" aria-hidden /> Excluir nicho
                  </button>
                  <span className="text-xs text-zinc-500">Bloqueado se houver leads vinculados.</span>
                </form>
              </div>
            </details>
          </article>
        ))}
      </div>

      {niches.length === 0 && (
        <div className="card-panel p-6 text-center text-sm text-zinc-500">
          Nenhum nicho cadastrado. Crie acima ou rode <span className="font-mono">npm run db:migrate</span> (seed iGaming).
        </div>
      )}
    </div>
  );
}
