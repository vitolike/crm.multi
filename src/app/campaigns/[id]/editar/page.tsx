import Link from "next/link";
import { redirect } from "next/navigation";
import { Megaphone } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { CampaignForm } from "@/components/campaign-form";
import { getChannelStatusesForCompany } from "@/lib/integrations/connections";
import { getCampaignDetail } from "@/lib/campaigns";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export default async function EditarCampanhaPage({ params }: Params) {
  const { id } = await params;
  const scope = await getScope();
  if (scope.role === "viewer") redirect(`/campaigns/${id}`);

  let campaign, companies, niches;
  try {
    const detail = await getCampaignDetail(id);
    campaign = detail.campaign;
    if (scope.companyId && campaign.companyId !== scope.companyId) {
      redirect(`/campaigns?error=${encodeURIComponent("Campanha de outra empresa (acesso restrito ao seu escopo).")}`);
    }
    if (campaign.enqueuedAt || (campaign.status !== "draft" && campaign.status !== "scheduled")) {
      redirect(
        `/campaigns/${id}?error=${encodeURIComponent("Esta campanha ja entrou em envio e nao pode ser editada. Duplique-a para criar uma nova versao.")}`,
      );
    }
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = scope.companyId
      ? companyRows.filter(({ company }) => company.id === scope.companyId)
      : companyRows;
    niches = nicheRows;
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    console.error("[campaigns/editar]", err);
    return <DbErrorPanel />;
  }

  const channelConfig = await getChannelStatusesForCompany(campaign.companyId).catch(() => []);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Megaphone className="h-4 w-4" aria-hidden />
          </span>
          Editar campanha
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          {campaign.name} — edição permitida enquanto for rascunho/agendada (antes do envio).
        </p>
      </div>

      <div className="card-panel p-5 sm:p-6">
        <CampaignForm
          companies={companies.map(({ company }) => ({ id: company.id, name: company.name }))}
          niches={niches.map((n) => ({ id: n.id, name: n.name, stages: n.stages ?? [] }))}
          initial={campaign}
          channelConfig={channelConfig}
        />
      </div>
      <p className="text-sm text-zinc-500">
        <Link href={`/campaigns/${id}`} className="font-medium text-blue-300 underline">← Voltar para a campanha</Link>
      </p>
    </div>
  );
}
