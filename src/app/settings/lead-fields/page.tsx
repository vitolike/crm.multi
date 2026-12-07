import { redirect } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { SelectInput } from "@/components/form-fields";
import { LeadFieldsAdmin, WebhookMappingForm, type AdminFieldRow, type WebhookMappingRow } from "@/components/lead-fields-admin";
import { formatDate } from "@/lib/format";
import { fieldHasData, listEffectiveLeadFields, listLeadFieldRows } from "@/lib/lead-fields";
import { listWebhookMappings } from "@/lib/lead-io-service";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function LeadFieldsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const scope = await getScope();
  if (scope.role !== "admin") redirect("/dashboard");
  const params = await searchParams;

  let niches, companies, fields: AdminFieldRow[] = [], previewDefs, webhookMappings: WebhookMappingRow[] = [];
  let nicheId = first(params.niche_id) || scope.nicheId || "";
  const companyParam = first(params.company_id);
  const companyId: string | null = companyParam || null;

  try {
    const [nicheRows, companyRows] = await Promise.all([listNiches(), listCompanies()]);
    niches = nicheRows.map((n) => ({ id: n.id, name: n.name }));
    companies = companyRows.map(({ company }) => ({ id: company.id, name: company.name }));
    if (!nicheId && niches[0]) nicheId = niches[0].id;

    if (nicheId) {
      const [rows, effective, mappings] = await Promise.all([
        listLeadFieldRows({ niche_id: nicheId, company_id: companyId, includeInactive: true }),
        listEffectiveLeadFields(nicheId, companyId),
        listWebhookMappings().catch(() => []),
      ]);
      previewDefs = effective;
      fields = await Promise.all(
        rows.map(async (r) => ({
          id: r.id,
          key: r.key,
          label: r.label,
          type: r.type,
          required: r.required,
          unique: r.unique,
          defaultValue: r.defaultValue,
          options: r.options ?? [],
          validationRules: r.validationRules ?? {},
          order: r.order,
          isActive: r.isActive,
          isSystem: r.isSystem,
          showInList: r.showInList,
          filterable: r.filterable,
          hasData: r.isSystem ? true : await fieldHasData(r).catch(() => false),
        })),
      );
      const companyName = new Map(companies.map((c) => [c.id, c.name]));
      const nicheName = new Map(niches.map((n) => [n.id, n.name]));
      webhookMappings = mappings.map((m) => ({
        id: m.id,
        provider: m.provider,
        companyName: companyName.get(m.companyId) ?? "—",
        nicheName: nicheName.get(m.nicheId) ?? "—",
        isActive: m.isActive,
        createdAt: formatDate(m.createdAt),
      }));
    }
  } catch (err) {
    console.error("[settings/lead-fields]", err);
    return <DbErrorPanel />;
  }

  const notice = first(params.created)
    ? "Campo criado."
    : first(params.updated)
      ? "Campo atualizado."
      : first(params.deleted)
        ? "Campo excluído."
        : first(params.deactivated)
          ? "Campo desativado (dados preservados)."
          : first(params.webhook)
            ? "Mapeamento de webhook salvo."
            : null;
  const errorParam = first(params.error);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
          </span>
          Campos do lead
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Schema dinâmico de cadastro: o que nasce aqui aparece no formulário do lead, no mapeamento de
          importação e na seleção de exportação. Campos legados do nicho são mesclados automaticamente.
        </p>
      </div>

      {notice ? (
        <div role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-300">{notice}</div>
      ) : null}
      {errorParam ? (
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>
      ) : null}

      <form method="get" action="/settings/lead-fields" className="card-panel flex flex-wrap items-end gap-3 p-4">
        <div className="w-full sm:w-64">
          <SelectInput
            id="lf-scope-niche"
            name="niche_id"
            label="Nicho"
            required
            defaultValue={nicheId}
            options={niches.map((n) => ({ value: n.id, label: n.name }))}
          />
        </div>
        <div className="w-full sm:w-64">
          <SelectInput
            id="lf-scope-company"
            name="company_id"
            label="Empresa"
            defaultValue={companyId ?? ""}
            options={[{ value: "", label: "Todas (global do nicho)" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]}
          />
        </div>
        <button type="submit" className="btn-primary-native h-11">Carregar escopo</button>
      </form>

      {nicheId ? (
        <>
          <LeadFieldsAdmin
            niches={niches}
            companies={companies}
            nicheId={nicheId}
            companyId={companyId}
            fields={fields}
            previewDefs={previewDefs ?? []}
          />
          <WebhookMappingForm niches={niches} companies={companies} mappings={webhookMappings} />
        </>
      ) : (
        <div className="card-panel p-5 text-sm text-zinc-300">Cadastre um nicho para começar.</div>
      )}
    </div>
  );
}
