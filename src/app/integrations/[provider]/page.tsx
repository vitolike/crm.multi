import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, ExternalLink } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { ProviderWizard } from "@/components/provider-wizard";
import { getConnection, resolveCatalog } from "@/lib/integrations/connections";
import { CHANNEL_LABELS, STATUS_LABELS, fieldByKey, getProvider } from "@/lib/integrations/registry";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ProviderWizardPage({
  params,
  searchParams,
}: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { provider: providerId } = await params;
  const sp = await searchParams;
  const provider = getProvider(providerId);
  if (!provider) notFound();

  const scope = await getScope();
  const canManage = scope.role === "admin" || scope.role === "operator";

  let companies: { id: string; name: string }[] = [];
  let dbOk = true;
  try {
    companies = (await listCompanies()).map(({ company }) => ({ id: company.id, name: company.name }));
  } catch (err) {
    dbOk = false;
    console.error("[provider-wizard]", err);
  }

  const queryCompany =
    typeof sp.company_id === "string" && UUID_RE.test(sp.company_id) ? sp.company_id : null;
  // Usuário restrito à empresa: ela prevalece. Senão, ?company_id= (seletor/catalogo) ou escopo do topo.
  const companyId =
    scope.companyId ?? (queryCompany && companies.some((c) => c.id === queryCompany) ? queryCompany : null);
  const companyName = companyId ? (companies.find((c) => c.id === companyId)?.name ?? null) : null;

  const catalog = companyId ? await resolveCatalog(companyId).catch(() => null) : null;
  const item = catalog?.items.find((i) => i.provider.id === provider.id) ?? null;
  const tableMissing = catalog?.tableMissing ?? false;

  let hasSavedSecrets: Record<string, boolean> = {};
  if (companyId && !tableMissing) {
    const row = await getConnection(companyId, provider.id).catch(() => null);
    if (row) {
      for (const field of provider.fields) {
        if (field.secret && row.config?.[field.key]) hasSavedSecrets[field.key] = true;
      }
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/integrations" className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-100">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar ao catálogo
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span
            className="flex h-12 w-12 items-center justify-center rounded-2xl text-sm font-bold text-white"
            style={{ backgroundColor: provider.color }}
            aria-hidden
          >
            {provider.initials}
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight">{provider.name}</h1>
            <p className="text-sm text-zinc-400">
              {CHANNEL_LABELS[provider.channel]}
              {item ? ` · ${STATUS_LABELS[item.status]}` : ""}
            </p>
          </div>
          <a
            href={provider.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-ghost-native ml-auto min-h-9 px-3 text-sm"
          >
            Docs <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">{provider.shortDescription}</p>
      </div>

      {!dbOk && <DbErrorPanel />}
      {tableMissing && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200" role="status">
          Rode <span className="font-mono">npm run db:migrate</span> (migration 0005) para salvar conexões por empresa.
        </div>
      )}

      {!scope.companyId && companies.length > 0 && (
        <form method="get" className="card-panel flex flex-wrap items-center gap-3 p-4">
          <label className="flex items-center gap-2 text-sm text-zinc-300" htmlFor="wiz-company">
            <Building2 className="h-4 w-4 text-blue-300" aria-hidden /> Empresa (tenant) desta conexão
          </label>
          <select id="wiz-company" name="company_id" defaultValue={companyId ?? ""} className="field-input min-h-10 w-auto min-w-48 flex-1 sm:flex-none">
            <option value="" disabled>Selecione a empresa…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <button type="submit" className="btn-ghost-native min-h-10 px-4 text-sm">Trocar empresa</button>
        </form>
      )}

      {!companyId ? (
        <div className="card-panel p-6 text-sm text-zinc-300">
          Selecione uma empresa acima para configurar {provider.name}. As credenciais e o status ficam
          salvos <strong>por empresa</strong> — é essa empresa que usa o provedor nas campanhas.
        </div>
      ) : (
        <ProviderWizard
          provider={provider}
          companyId={companyId}
          companyName={companyName}
          initialStatus={item?.status ?? "not_connected"}
          initialLastError={item?.lastError ?? null}
          publicConfig={item?.publicConfig ?? {}}
          hasSavedSecrets={hasSavedSecrets}
          canManage={canManage}
        />
      )}

      <p className="text-xs text-zinc-600">
        Chaves de campo do wizard: {provider.fields.map((f) => `${f.key}${fieldByKey(provider, f.key)?.secret ? " (segredo)" : ""}`).join(" · ")}
      </p>
    </div>
  );
}
