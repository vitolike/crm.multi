import { Building2, Pencil, Trash2 } from "lucide-react";
import { deleteCompanyAction } from "@/app/actions";
import { CompanyForm } from "@/components/company-form";
import { DbErrorPanel } from "@/components/db-error";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const { role } = await getScope();
  const isAdmin = role === "admin";
  const notice = sp.created ? "Empresa criada." : sp.updated ? "Empresa atualizada." : null;
  const errorParam = typeof sp.error === "string" ? sp.error : null;

  let rows, niches;
  try {
    [rows, niches] = await Promise.all([listCompanies(), listNiches()]);
  } catch (err) {
    console.error("[companies]", err);
    return <DbErrorPanel />;
  }
  const nicheName = new Map(niches.map((n) => [n.id, n.name]));

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
            <Building2 className="h-5 w-5" aria-hidden />
          </span>
          Empresas
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Empresas (operações) vinculadas a um ou mais nichos. O seletor no topo filtra os leads por empresa.
        </p>
      </div>

      {notice && <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-300">{notice}</div>}
      {errorParam && <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>}

      {isAdmin && (
        <section className="card-panel p-5 sm:p-6">
          <h2 className="mb-4 text-base font-bold">Nova empresa</h2>
          <CompanyForm niches={niches} />
        </section>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {rows.map(({ company, nicheIds }) => (
          <article key={company.id} className="card-panel p-5">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold">{company.name}</h3>
                <p className="font-mono text-xs text-zinc-400">
                  {company.slug}
                  {company.domain ? ` · ${company.domain}` : ""}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  company.status === "active" ? "bg-emerald-400/15 text-emerald-300" : "bg-zinc-800 text-zinc-300"
                }`}
              >
                {company.status === "active" ? "ativa" : company.status}
              </span>
            </header>

            {company.legalName && <p className="mt-2 text-sm text-zinc-300">{company.legalName}</p>}

            <div className="mt-3 flex flex-wrap gap-1.5">
              {nicheIds.map((id) => (
                <span key={id} className="rounded-full bg-amber-400/10 px-2.5 py-1 text-xs font-medium text-amber-200">
                  {nicheName.get(id) ?? id}
                </span>
              ))}
              {nicheIds.length === 0 && <span className="text-xs text-zinc-400">nenhum nicho vinculado</span>}
            </div>

            {isAdmin && (
            <details className="mt-4 border-t border-zinc-800 pt-3">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-amber-300">
                <Pencil className="h-4 w-4" aria-hidden /> Editar / excluir
              </summary>
              <div className="mt-4">
                <CompanyForm niches={niches} initial={company} initialNicheIds={nicheIds} />
                <form action={deleteCompanyAction} className="mt-4 flex items-center gap-3 border-t border-zinc-800 pt-4">
                  <input type="hidden" name="company_id" value={company.id} />
                  <button type="submit" className="btn-danger-native">
                    <Trash2 className="h-4 w-4" aria-hidden /> Excluir empresa
                  </button>
                  <span className="text-xs text-zinc-400">Bloqueado se houver leads vinculados.</span>
                </form>
              </div>
            </details>
            )}
          </article>
        ))}
      </div>

      {rows.length === 0 && (
        <div className="card-panel p-6 text-center text-sm text-zinc-400">
          Nenhuma empresa cadastrada. Crie acima ou rode <span className="font-mono">npm run db:migrate</span> (seed).
        </div>
      )}
    </div>
  );
}
