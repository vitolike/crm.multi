import Link from "next/link";
import { redirect } from "next/navigation";
import { Megaphone } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { CampaignForm } from "@/components/campaign-form";
import { getChannelStatusesForCompany } from "@/lib/integrations/connections";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function NovaCampanhaPage() {
  const scope = await getScope();
  if (scope.role === "viewer") redirect("/campaigns");

  let companies, niches;
  try {
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = scope.companyId
      ? companyRows.filter(({ company }) => company.id === scope.companyId)
      : companyRows;
    niches = nicheRows;
  } catch (err) {
    console.error("[campaigns/nova]", err);
    return <DbErrorPanel />;
  }

  const channelConfig = await getChannelStatusesForCompany(scope.companyId ?? null).catch(() => []);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Megaphone className="h-4 w-4" aria-hidden />
          </span>
          Nova campanha
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure canais (WhatsApp, e-mail, SMS, Telegram), mensagens com variáveis e o público a partir dos leads.
          Criar salva como rascunho/agendada — nada é enviado ainda.
        </p>
      </div>

      {companies.length === 0 ? (
        <div className="card-panel p-5 text-sm text-zinc-300">
          <p>Nenhuma empresa disponível para campanhas. Cadastre uma empresa primeiro:</p>
          <div className="mt-3 flex gap-2">
            <Link href="/companies" className="btn-primary-native">Empresas</Link>
            <Link href="/niches" className="btn-ghost-native">Nichos</Link>
          </div>
        </div>
      ) : (
        <div className="card-panel p-5 sm:p-6">
          <CampaignForm
            companies={companies.map(({ company }) => ({ id: company.id, name: company.name }))}
            niches={niches.map((n) => ({ id: n.id, name: n.name, stages: n.stages ?? [] }))}
            defaultCompanyId={scope.companyId}
            defaultNicheId={scope.nicheId}
            channelConfig={channelConfig}
          />
        </div>
      )}
    </div>
  );
}
