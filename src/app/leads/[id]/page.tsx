import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, NotebookPen, PencilLine, Save, StickyNote, Tags, Trash2 } from "lucide-react";
import { addLeadNoteAction, deleteLeadAction, updateLeadOrgAction } from "@/app/actions";
import { DbErrorPanel } from "@/components/db-error";
import { LeadForm } from "@/components/lead-form";
import { StatusChip } from "@/components/status-chip";
import { StatusForm } from "@/components/status-form";
import { formatDate, formatMetadataValue, initials, maskCpf } from "@/lib/format";
import { listAllEffectiveLeadFields, listEffectiveLeadFields } from "@/lib/lead-fields";
import { getScope } from "@/lib/scope";
import { getLeadDetail, listCompanies, listLeadActivities, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const notice = sp.created
    ? "Lead criado com sucesso."
    : sp.note
      ? "Nota adicionada à timeline."
      : sp.updated
        ? "Lead atualizado."
        : null;
  const errorParam = typeof sp.error === "string" ? sp.error : null;

  let detail, activities, companies, niches, fieldDefs, leadDefs;
  try {
    [detail, activities, companies, niches] = await Promise.all([
      getLeadDetail(id),
      listLeadActivities(id),
      listCompanies().then((rows) => rows.map(({ company }) => company)),
      listNiches(),
    ]);
    fieldDefs = await listAllEffectiveLeadFields(
      niches.map((n) => n.id),
      companies.map((c) => c.id),
    ).catch(() => []);
    leadDefs = detail.niche
      ? await listEffectiveLeadFields(detail.niche.id, detail.lead.companyId).catch(() => [])
      : [];
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("nao encontrado")) return notFound();
    console.error("[leads/[id]]", err);
    return <DbErrorPanel />;
  }

  const { lead, company, niche } = detail;
  const { role } = await getScope();
  const canEdit = role === "admin" || role === "operator";
  const defs = leadDefs?.length ? leadDefs : (niche?.customFields ?? []);
  const defByKey = new Map(defs.map((d) => [d.key, d]));
  const extraMetaKeys = Object.keys(lead.metadata ?? {}).filter((k) => !defByKey.has(k));

  const fields: { label: string; value: React.ReactNode }[] = [
    { label: "Nome", value: lead.name },
    {
      label: "E-mail",
      value: lead.email ? <a className="text-blue-300 hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> : "—",
    },
    {
      label: "Telefone",
      value: lead.phone ? <a className="text-blue-300 hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a> : "—",
    },
    { label: "CPF", value: maskCpf(lead.cpf) },
    { label: "Documento", value: lead.document ?? "—" },
    { label: "Origem", value: lead.source },
    { label: "Score", value: String(lead.score) },
    { label: "Responsável", value: lead.assignedTo ?? "—" },
    { label: "Criado em", value: formatDate(lead.createdAt) },
    { label: "Última atividade", value: formatDate(lead.lastActivityAt) },
  ];

  return (
    <div className="space-y-5">
      <Link href="/leads" className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-300 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar para leads
      </Link>

      {notice && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{notice}</div>
      )}
      {errorParam && (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>
      )}

      <div className="card-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-blue-600 font-display text-lg font-bold text-white">
            {initials(lead.name)}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold tracking-tight">{lead.name}</h1>
            <p className="mt-1 text-sm text-zinc-400">
              {company?.name ?? "Empresa"} · {niche?.name ?? "Nicho"} · origem {lead.source}
            </p>
            <div className="mt-2">
              <StatusChip status={lead.status} stages={niche?.stages} />
            </div>
          </div>
          <span className="rounded-xl bg-zinc-800 px-3 py-1.5 text-sm font-semibold">Score {lead.score}</span>
        </div>

        <dl className="mt-6 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((f) => (
            <div key={f.label}>
              <dt className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{f.label}</dt>
              <dd className="mt-0.5 text-sm text-zinc-50">{f.value}</dd>
            </div>
          ))}
        </dl>

        {(defs.length > 0 || extraMetaKeys.length > 0) && (
          <div className="mt-6 border-t border-zinc-800 pt-5">
            <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
              <Tags className="h-4 w-4 text-blue-300" aria-hidden /> Campos do nicho (metadata)
            </h2>
            <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {defs.map((def) => (
                <div key={def.key}>
                  <dt className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{def.label}</dt>
                  <dd className="mt-0.5 text-sm">{formatMetadataValue(lead.metadata?.[def.key])}</dd>
                </div>
              ))}
              {extraMetaKeys.map((key) => (
                <div key={key}>
                  <dt className="font-mono text-xs font-semibold tracking-wide text-zinc-400 uppercase">{key}</dt>
                  <dd className="mt-0.5 text-sm">{formatMetadataValue(lead.metadata?.[key])}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {lead.notes && (
          <div className="mt-6 border-t border-zinc-800 pt-5">
            <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
              <NotebookPen className="h-4 w-4 text-blue-300" aria-hidden /> Observações
            </h2>
            <p className="mt-2 text-sm whitespace-pre-wrap text-zinc-200">{lead.notes}</p>
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-3">
          {canEdit && (
          <section className="card-panel p-5 sm:p-6">
            <h2 className="mb-4 flex items-center gap-2 text-base font-bold">
              <PencilLine className="h-4 w-4 text-blue-300" aria-hidden /> Editar lead
            </h2>
            <LeadForm companies={companies} niches={niches} fieldDefs={fieldDefs} initial={lead} />
          </section>
          )}

          {canEdit && (
          <section className="card-panel !border-red-400/30 p-5">
            <details>
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-red-300">
                <Trash2 className="h-4 w-4" aria-hidden /> Excluir lead
              </summary>
              <form action={deleteLeadAction} className="mt-3 flex flex-wrap items-center gap-3">
                <input type="hidden" name="lead_id" value={lead.id} />
                <p className="text-sm text-zinc-300">Excluir permanentemente este lead e seu histórico?</p>
                <button type="submit" className="btn-danger-native">Excluir definitivamente</button>
              </form>
            </details>
          </section>
          )}
        </div>

        <div className="space-y-5 lg:col-span-2">
          {canEdit && (
          <section className="card-panel p-5">
            <h2 className="mb-3 text-sm font-bold">Etapa no funil</h2>
            <StatusForm leadId={lead.id} currentStatus={lead.status} stages={niche?.stages ?? []} />
          </section>
          )}

          {canEdit && (
          <section className="card-panel p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
              <Tags className="h-4 w-4 text-blue-300" aria-hidden /> Organização
            </h2>
            <form action={updateLeadOrgAction} className="space-y-3">
              <input type="hidden" name="lead_id" value={lead.id} />
              <div>
                <label className="field-label" htmlFor="lead-tags">Tags (separadas por vírgula)</label>
                <input
                  id="lead-tags"
                  name="tags"
                  defaultValue={Array.isArray(lead.metadata?.tags) ? (lead.metadata.tags as unknown[]).join(", ") : ""}
                  className="field-input"
                  placeholder="vip, cassino-sp, afiliado-x"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="lead-followup">Follow-up</label>
                <input
                  id="lead-followup"
                  name="follow_up_at"
                  type="date"
                  defaultValue={typeof lead.metadata?.follow_up_at === "string" ? lead.metadata.follow_up_at.slice(0, 10) : ""}
                  className="field-input"
                />
                <p className="mt-1 text-xs text-zinc-500">Aparece no dashboard em “Follow-ups” na data (ou quando atrasar).</p>
              </div>
              <button type="submit" className="btn-primary-native">
                <Save className="h-4 w-4" aria-hidden /> Salvar organização
              </button>
            </form>
          </section>
          )}

          <section className="card-panel p-5">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold">
              <History className="h-4 w-4 text-blue-300" aria-hidden /> Histórico / timeline
            </h2>
            {activities.length === 0 ? (
              <p className="text-sm text-zinc-400">Sem atividades registradas.</p>
            ) : (
              <ol className="space-y-4">
                {activities.map((act) => (
                  <li key={act.id} className="relative pl-5">
                    <span className="absolute top-1.5 left-0 h-2 w-2 rounded-full bg-blue-500/100" aria-hidden />
                    <p className="text-sm font-medium text-zinc-50">{act.title}</p>
                    {act.description && <p className="mt-0.5 text-sm text-zinc-300">{act.description}</p>}
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {formatDate(act.createdAt)} · {act.actor} · <span className="font-mono">{act.type}</span>
                    </p>
                  </li>
                ))}
              </ol>
            )}
            {canEdit && (
              <form action={addLeadNoteAction} className="mt-5 space-y-2 border-t border-zinc-800 pt-4">
                <input type="hidden" name="lead_id" value={lead.id} />
                <label className="field-label" htmlFor="lead-note">Adicionar nota</label>
                <textarea
                  id="lead-note"
                  name="note"
                  required
                  rows={3}
                  className="field-input"
                  placeholder="Ex.: liguei para o player, combinamos bônus de boas-vindas…"
                />
                <button type="submit" className="btn-ghost-native">
                  <StickyNote className="h-4 w-4 text-blue-300" aria-hidden /> Adicionar à timeline
                </button>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
