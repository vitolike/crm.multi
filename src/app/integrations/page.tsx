import { Plug2 } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { IntegrationsCatalog, type CatalogCardData } from "@/components/integrations-catalog";
import { EmailSenderPool } from "@/components/email-sender-pool";
import { listEmailSenderAccounts } from "@/lib/email/sender-pool";
import { resolveCatalog } from "@/lib/integrations/connections";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const scope = await getScope();
  const canManage = scope.role === "admin" || scope.role === "operator";

  let companies: Awaited<ReturnType<typeof listCompanies>> = [];
  let dbOk = true;
  try {
    companies = await listCompanies();
  } catch (err) {
    dbOk = false;
    console.error("[integrations]", err);
  }

  const companyId = scope.companyId ?? null;
  const companyName = companyId
    ? (companies.find((c) => c.company.id === companyId)?.company.name ?? null)
    : null;

  const { items, tableMissing } = await resolveCatalog(companyId).catch(async (err) => {
    console.error("[integrations] catálogo:", err);
    return resolveCatalog(null);
  });
  const pool = companyId
    ? await listEmailSenderAccounts(companyId).catch((err) => {
        console.error("[integrations] pool de e-mail:", err);
        return { accounts: [], tableMissing: false };
      })
    : { accounts: [], tableMissing: false };

  const cards: CatalogCardData[] = items.map((item) => ({
    providerId: item.provider.id,
    name: item.provider.name,
    channel: item.provider.channel,
    initials: item.provider.initials,
    color: item.provider.color,
    shortDescription: item.provider.shortDescription,
    aliases: item.provider.aliases,
    docsUrl: item.provider.docsUrl,
    status: item.status,
    source: item.source,
    detail: item.detail,
    lastValidatedAt: item.lastValidatedAt,
    lastError: item.lastError,
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Plug2 className="h-4 w-4" aria-hidden />
          </span>
          Integrações
        </h1>
        <p className="mt-1 max-w-2xl text-[13px] text-zinc-400">
          Catálogo de provedores de terceiros. Escolha um provedor para conectar — credenciais ficam
          criptografadas por empresa e são validadas contra o provedor no wizard. Vários provedores
          podem coexistir no mesmo canal. Para gerar a chave que sistemas externos usam na API REST,
          veja <a className="text-sky-300 underline" href="/developers">API para desenvolvedores</a>.
        </p>
      </div>

      {!dbOk && <DbErrorPanel />}
      {tableMissing && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200" role="status">
          Conexões por empresa ainda não migradas: rode <span className="font-mono">npm run db:migrate</span>{" "}
          (migration 0005). Até lá o catálogo mostra apenas o status global via <span className="font-mono">.env</span>.
        </div>
      )}

      <EmailSenderPool
        companyId={companyId}
        companyName={companyName}
        canManage={canManage}
        accounts={pool.accounts}
        tableMissing={pool.tableMissing}
      />

      <IntegrationsCatalog items={cards} companyId={companyId} companyName={companyName} canManage={canManage} />
    </div>
  );
}
