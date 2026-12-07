import { Pencil, Trash2 } from "lucide-react";
import { deleteCompanyAction } from "@/app/actions";
import { CompanyForm } from "@/components/company-form";
import { DbErrorPanel } from "@/components/db-error";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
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
        <h1 className="text-2xl font-bold tracking-tight">Empresas</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Empresas (operações) vinculadas a um ou mais nichos. O seletor no topo filtra os leads por empresa.
        </p>
      </div>

      {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      {errorParam && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorParam}</div>}

      <section className="card-panel p-5 sm:p-6">
        <h2 className="mb-4 text-base font-bold">Nova empresa</h2>
        <CompanyForm niches={niches} />
      </section>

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
                  company.status === "active" ? "bg-emerald-100 text-emerald-800" : "bg-zinc-100 text-zinc-600"
                }`}
              >
                {company.status === "active" ? "ativa" : company.status}
              </span>
            </header>

            {company.legalName && <p className="mt-2 text-sm text-zinc-600">{company.legalName}</p>}

            <div className="mt-3 flex flex-wrap gap-1.5">
              {nicheIds.map((id) => (
                <span key={id} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800">
                  {nicheName.get(id) ?? id}
                </span>
              ))}
              {nicheIds.length === 0 && <span className="text-xs text-zinc-400">nenhum nicho vinculado</span>}
            </div>

            <details className="mt-4 border-t border-zinc-100 pt-3">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-blue-700">
                <Pencil className="h-4 w-4" aria-hidden /> Editar / excluir
              </summary>
              <div className="mt-4">
                <CompanyForm niches={niches} initial={company} initialNicheIds={nicheIds} />
                <form action={deleteCompanyAction} className="mt-4 flex items-center gap-3 border-t border-zinc-100 pt-4">
                  <input type="hidden" name="company_id" value={company.id} />
                  <button type="submit" className="btn-danger-native">
                    <Trash2 className="h-4 w-4" aria-hidden /> Excluir empresa
                  </button>
                  <span className="text-xs text-zinc-500">Bloqueado se houver leads vinculados.</span>
                </form>
              </div>
            </details>
          </article>
        ))}
      </div>

      {rows.length === 0 && (
        <div className="card-panel p-6 text-center text-sm text-zinc-500">
          Nenhuma empresa cadastrada. Crie acima ou rode <span className="font-mono">npm run db:migrate</span> (seed).
        </div>
      )}
    </div>
  );
}
