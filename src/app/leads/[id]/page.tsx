import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, NotebookPen, PencilLine, StickyNote, Trash2 } from "lucide-react";
import { addLeadNoteAction, deleteLeadAction } from "@/app/actions";
import { DbErrorPanel } from "@/components/db-error";
import { LeadForm } from "@/components/lead-form";
import LeadLifecycleFlow from "@/components/lead-lifecycle-flow";
import { StatusChip } from "@/components/status-chip";
import { formatDate, initials, maskCpf } from "@/lib/format";
import { getScope } from "@/lib/scope";
import {
  getLeadDetail,
  listCampaignDeliveriesForLead,
  listChatInteractionsForLead,
  listCompanies,
  listLeadActivities,
  listNiches,
} from "@/lib/services";

export const dynamic = "force-dynamic";

function StatCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-[#0f1321]/50 p-4">
      <p className="text-xs text-zinc-500 uppercase tracking-wider">{label}</p>
      <p className="mt-1 text-xl font-bold text-zinc-100 tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-[11px] text-zinc-500">{sub}</p>}
    </div>
  );
}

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

  let detail, activities, companies, niches, deliveries, interactions;
  try {
    [detail, activities, companies, niches, deliveries, interactions] =
      await Promise.all([
        getLeadDetail(id),
        listLeadActivities(id),
        listCompanies().then((rows) => rows.map(({ company }) => company)),
        listNiches(),
        listCampaignDeliveriesForLead(id),
        listChatInteractionsForLead(id),
      ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("nao encontrado")) return notFound();
    console.error("[leads/[id]]", err);
    return <DbErrorPanel />;
  }

  const { lead, company, niche } = detail;
  const { role } = await getScope();
  const canEdit = role === "admin" || role === "operator";
  const messages = interactions?.messages ?? [];
  const userInteractions = messages.filter((m) => m.role === "user").length;

  const stageLabel = (key: string) => niche?.stages?.find((s) => s.key === key)?.label ?? key;
  const currentStageLabel = stageLabel(lead.status);

  const fields: { label: string; value: React.ReactNode }[] = [
    { label: "Nome", value: lead.name },
    {
      label: "E-mail",
      value: lead.email ? (
        <a className="text-blue-300 hover:underline" href={`mailto:${lead.email}`}>
          {lead.email}
        </a>
      ) : "—",
    },
    {
      label: "Telefone",
      value: lead.phone ? (
        <a className="text-blue-300 hover:underline" href={`tel:${lead.phone}`}>
          {lead.phone}
        </a>
      ) : "—",
    },
    { label: "CPF", value: maskCpf(lead.cpf) },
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

      {/* Identidade do lead */}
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
          <span className="rounded-xl bg-zinc-800 px-3 py-1.5 text-sm font-semibold">
            Score {lead.score}
          </span>
        </div>

        <dl className="mt-6 grid gap-x-4 gap-y-2 sm:grid-cols-3 text-sm">
          {fields.map((f) => (
            <div key={f.label}>
              <dt className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{f.label}</dt>
              <dd className="mt-0.5 text-sm text-zinc-50">{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Resumo da linha de tempo */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Comunicacoes enviadas" value={deliveries.length} sub="E-mail, WhatsApp, SMS, Telegram, voz" />
        <StatCard label="Interacoes do lead" value={userInteractions} sub="Mensagens enviadas pelo contato" />
        <StatCard label="Estagio atual" value={currentStageLabel} sub={niche?.stages ? "Funil do nicho" : "—"} />
      </div>

      {/* Ciclo de vida (fluxo 3D com Three.js) */}
      <section className="card-panel p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-3">
          <History className="h-4 w-4 text-blue-300" aria-hidden />
          <h2 className="text-sm font-bold text-zinc-100">Ciclo de vida e comunicacoes</h2>
        </div>
        <p className="text-sm text-zinc-400 mb-4">
          Fluxo cronologico: criacao, mudancas de funil, comunicacoes enviadas e interacoes do lead.
          Clique em um no para ver o detalhe.
        </p>
        <LeadLifecycleFlow
          activities={activities}
          deliveries={deliveries}
          messages={messages}
          stages={niche?.stages ?? []}
          currentStatus={lead.status}
        />
      </section>

      {/* Historico / timeline */}
      <section className="card-panel p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-3">
          <NotebookPen className="h-4 w-4 text-blue-300" aria-hidden />
          <h2 className="text-sm font-bold text-zinc-100">Historico / timeline</h2>
        </div>
        {activities.length === 0 ? (
          <p className="text-sm text-zinc-400">Sem atividades registradas.</p>
        ) : (
          <ol className="space-y-3">
            {activities.map((act) => (
              <li key={act.id} className="flex gap-3">
                <span className="shrink-0 w-2 h-2 rounded-full bg-blue-500/100 mt-[3px]" aria-hidden />
                <div>
                  <p className="text-sm font-medium text-zinc-50">{act.title}</p>
                  {act.description && <p className="mt-0.5 text-sm text-zinc-300">{act.description}</p>}
                  <p className="mt-0.5 text-xs text-zinc-400">
                    {formatDate(act.createdAt)} · {act.actor} · <span className="font-mono">{act.type}</span>
                  </p>
                </div>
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
              placeholder="Ex.: liguei para o player, combinamos bonus de boas-vindas…"
            />
            <button type="submit" className="btn-ghost-native">
              <StickyNote className="h-4 w-4 text-blue-300" aria-hidden /> Adicionar à timeline
            </button>
          </form>
        )}
      </section>

      {/* Edicao (apenas administradores/operadores) */}
      {canEdit && (
        <section className="card-panel p-5 sm:p-6">
          <div className="flex items-center gap-2 mb-3">
            <PencilLine className="h-4 w-4 text-blue-300" aria-hidden />
            <h2 className="text-sm font-bold text-zinc-100">Editar lead</h2>
          </div>
          <LeadForm
            companies={companies}
            niches={niche ? [niche] : []}
            fieldDefs={[]}
            initial={lead}
          />
          <form action={deleteLeadAction} className="mt-4 flex items-center gap-3 border-t border-zinc-800 pt-3">
            <input type="hidden" name="lead_id" value={lead.id} />
            <button type="submit" className="btn-danger-native text-sm">
              <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden /> Excluir definitivamente
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
