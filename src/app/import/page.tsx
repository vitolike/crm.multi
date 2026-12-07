import Link from "next/link";
import { redirect } from "next/navigation";
import { Upload } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { ImportForm } from "@/components/import-form";
import { listAllEffectiveLeadFields } from "@/lib/lead-fields";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const { role } = await getScope();
  if (role === "viewer") redirect("/leads");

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
    console.error("[import]", err);
    return <DbErrorPanel />;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Upload className="h-4 w-4" aria-hidden />
          </span>
          Importar leads
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          CSV, TXT, Excel ou JSON — com prévia, mapeamento de colunas (inclui campos dinâmicos), deduplicação
          configurável, validação linha a linha e processamento em lotes com relatório de erros.
        </p>
      </div>

      {companies.length === 0 || niches.length === 0 ? (
        <div className="card-panel p-5 text-sm text-zinc-300">
          <p>Cadastre pelo menos uma <strong>empresa</strong> e um <strong>nicho</strong> antes de importar.</p>
          <div className="mt-3 flex gap-2">
            <Link href="/companies" className="btn-primary-native">Empresas</Link>
            <Link href="/niches" className="btn-ghost-native">Nichos</Link>
          </div>
        </div>
      ) : (
        <div className="card-panel p-5 sm:p-6">
          <ImportForm companies={companies} niches={niches} fieldDefs={fieldDefs} />
        </div>
      )}
    </div>
  );
}
