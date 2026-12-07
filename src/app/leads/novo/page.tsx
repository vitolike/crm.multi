import Link from "next/link";
import { DbErrorPanel } from "@/components/db-error";
import { LeadForm } from "@/components/lead-form";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function NovoLeadPage() {
  const scope = await getScope();
  let companies, niches;
  try {
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = companyRows.map(({ company }) => company);
    niches = nicheRows;
  } catch (err) {
    console.error("[leads/novo]", err);
    return <DbErrorPanel />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Novo lead</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Campos do nicho selecionado aparecem automaticamente (player, afiliado, primeiro depósito…).
        </p>
      </div>

      {companies.length === 0 || niches.length === 0 ? (
        <div className="card-panel p-5 text-sm text-zinc-600">
          <p>
            Antes de criar leads, cadastre pelo menos uma <strong>empresa</strong> e um <strong>nicho</strong>:
          </p>
          <div className="mt-3 flex gap-2">
            <Link href="/companies" className="btn-primary-native">Empresas</Link>
            <Link href="/niches" className="btn-ghost-native">Nichos</Link>
          </div>
          <p className="mt-3 text-xs text-zinc-500">
            Ou rode <span className="font-mono">npm run db:migrate</span> para aplicar o seed inicial (iGaming + empresa demo).
          </p>
        </div>
      ) : (
        <div className="card-panel p-5 sm:p-6">
          <LeadForm
            companies={companies}
            niches={niches}
            defaultCompanyId={scope.companyId}
            defaultNicheId={scope.nicheId}
          />
        </div>
      )}
    </div>
  );
}
