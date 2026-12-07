import Link from "next/link";
import { redirect } from "next/navigation";
import { UserPlus } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { LeadForm } from "@/components/lead-form";
import { listAllEffectiveLeadFields } from "@/lib/lead-fields";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function NovoLeadPage() {
  const scope = await getScope();
  if (scope.role === "viewer") redirect("/leads");
  let companies, niches, fieldDefs;
  try {
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = companyRows.map(({ company }) => company);
    niches = nicheRows;
    fieldDefs = await listAllEffectiveLeadFields(
      niches.map((n) => n.id),
      companies.map((c) => c.id),
    ).catch(() => []);
  } catch (err) {
    console.error("[leads/novo]", err);
    return <DbErrorPanel />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <UserPlus className="h-4 w-4" aria-hidden />
          </span>
          Novo lead
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Campos do nicho selecionado aparecem automaticamente (player, afiliado, primeiro depósito…).
        </p>
      </div>

      {companies.length === 0 || niches.length === 0 ? (
        <div className="card-panel p-5 text-sm text-zinc-300">
          <p>
            Antes de criar leads, cadastre pelo menos uma <strong>empresa</strong> e um <strong>nicho</strong>:
          </p>
          <div className="mt-3 flex gap-2">
            <Link href="/companies" className="btn-primary-native">Empresas</Link>
            <Link href="/niches" className="btn-ghost-native">Nichos</Link>
          </div>
          <p className="mt-3 text-xs text-zinc-400">
            Ou rode <span className="font-mono">npm run db:migrate</span> para aplicar o seed inicial (iGaming + empresa demo).
          </p>
        </div>
      ) : (
        <div className="card-panel p-5 sm:p-6">
          <LeadForm
            companies={companies}
            niches={niches}
            fieldDefs={fieldDefs}
            defaultCompanyId={scope.companyId}
            defaultNicheId={scope.nicheId}
          />
        </div>
      )}
    </div>
  );
}
