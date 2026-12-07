import { TrendingUp } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { cxInsights, listCxAutomation } from "@/lib/cx/queries";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card-panel p-4">
      <p className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold text-zinc-50">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

export default async function InsightsPage() {
  let companyId: string | null = null;
  let data: Awaited<ReturnType<typeof cxInsights>> | null = null;
  let segments: Awaited<ReturnType<typeof listCxAutomation>>["segments"] = [];
  try {
    const { companyId: scoped } = await getScope();
    companyId = scoped ?? (await listCompanies())[0]?.company.id ?? null;
    if (companyId) {
      data = await cxInsights(companyId);
      segments = (await listCxAutomation(companyId)).segments;
    }
  } catch (err) {
    console.error("[insights]", err);
    return <DbErrorPanel />;
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
            <TrendingUp className="h-4 w-4" aria-hidden />
          </span>
          Insights — CX analytics
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Dashboards de atendimento e e-mail, ROI/atribuição por campanha e segmentos. APIs em <code className="rounded bg-white/[0.06] px-1">/api/v1/cx/analytics/*</code> e <code className="rounded bg-white/[0.06] px-1">/api/v1/cx/segments</code>.
        </p>
      </div>
      {!data ? (
        <div className="card-panel p-6 text-sm text-zinc-400">Nenhuma empresa cadastrada ainda.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Tickets" value={String(data.support.total)} hint={Object.entries(data.support.volume_by_channel).map(([c, n]) => `${c}: ${n}`).join(" · ") || "sem volume"} />
            <Stat label="SLA cumprido" value={`${Math.round(data.support.sla_compliance * 100)}%`} />
            <Stat label="CSAT médio" value={data.support.avg_csat ? data.support.avg_csat.toFixed(1) : "—"} hint="escala 1–5" />
            <Stat label="Contenção do bot" value={`${Math.round(data.support.bot_containment * 100)}%`} />
            <Stat label="E-mails enviados" value={String(data.email.sent)} hint={`entregues (base): ${data.email.delivered}`} />
            <Stat label="Abertura" value={`${Math.round(data.email.open_rate * 100)}%`} hint={`cliques: ${data.email.click}`} />
            <Stat label="Bounce / unsub" value={`${data.email.bounce} / ${data.email.unsubscribe}`} />
            <Stat label="Reclamações" value={String(data.email.complaint)} />
          </div>
          <section className="card-panel p-5">
            <h2 className="mb-2 text-base font-bold">Segmentos</h2>
            {segments.length === 0 ? (
              <p className="text-sm text-zinc-400">Nenhum segmento CX cadastrado. Crie via <code>POST /api/v1/cx/segments</code> (definição AND/OR/NOT sobre campos do lead).</p>
            ) : (
              <ul className="space-y-1.5 text-sm text-zinc-300">
                {segments.map((s) => (
                  <li key={s.id}><span className="font-medium text-zinc-100">{s.name}</span> — {s.memberCount} membro(s) {s.isDynamic ? "(dinâmico)" : "(estático)"}</li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
