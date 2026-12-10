import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Mail } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { EmailEditor } from "@/components/email/email-editor";
import { campaignEmailSettings, getCampaign } from "@/lib/campaigns";
import { campaignEmailDocument, editableEmailError } from "@/lib/email/service";
import { resolveSenders } from "@/lib/integrations/connections";
import { getScope } from "@/lib/scope";
import { PROVIDERS } from "@/lib/integrations/registry";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export default async function EditarEmailCampanhaPage({ params }: Params) {
  const { id } = await params;
  const scope = await getScope();
  if (scope.role === "viewer") redirect(`/campaigns/${id}`);

  let campaign;
  try {
    campaign = await getCampaign(id);
  } catch (err) {
    console.error("[campaigns/[id]/editor]", err);
    return <DbErrorPanel />;
  }

  if (scope.companyId && campaign.companyId !== scope.companyId) {
    redirect(`/campaigns?error=${encodeURIComponent("Campanha de outra empresa (acesso restrito ao seu escopo).")}`);
  }
  const editError = editableEmailError(campaign);
  if (editError) {
    redirect(`/campaigns/${id}?error=${encodeURIComponent(editError)}`);
  }

  const senders = await resolveSenders(campaign.companyId).catch(() => []);
  const configuredIds = new Set(senders.filter((s) => s.channel === "email").map((s) => s.providerId));
  const providers = PROVIDERS.filter((p) => p.channel === "email").map((p) => ({
    id: p.id,
    label: p.name,
    configured: configuredIds.has(p.id),
  }));

  const tpl = campaign.templates?.email;
  const settings = campaignEmailSettings(campaign);

  return (
    <div className="space-y-5">
      <div>
        <Link href={`/campaigns/${id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-300 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar para a campanha
        </Link>
        <h1 className="mt-2 flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-400/10 text-sky-300">
            <Mail className="h-4 w-4" aria-hidden />
          </span>
          Editor de e-mail — {campaign.name}
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">
          Arraste blocos, edite nas propriedades e veja a prévia desktop/mobile. Salvar persiste o documento
          editável e o HTML compilado; sair para a campanha e usar <strong className="text-zinc-200">Enviar agora</strong> dispara aos leads.
          {!(campaign.channels ?? []).includes("email") && " Salvar aqui adiciona o canal de e-mail à campanha."}
        </p>
      </div>

      <EmailEditor
        campaignId={campaign.id}
        campaignName={campaign.name}
        initialDocument={campaignEmailDocument(campaign)}
        initialSubject={tpl?.subject ?? ""}
        initialPreheader={tpl?.preheader ?? ""}
        initialSettings={settings}
        providers={providers}
      />
    </div>
  );
}
