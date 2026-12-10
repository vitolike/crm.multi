import Link from "next/link";
import { ArrowLeft, Megaphone, Pencil } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import {
  CAMPAIGN_CHANNELS_ORDER,
  CampaignStatusChip,
  ChannelChip,
  DeliveryStatusChip,
  CHANNEL_META,
} from "@/components/campaign-badges";
import { CampaignActionForm, ScheduleCampaignForm } from "@/components/campaign-action-forms";
import {
  cancelCampaignAction,
  deleteCampaignAction,
  duplicateCampaignAction,
  pauseCampaignAction,
  resumeCampaignAction,
  retryFailedCampaignAction,
  scheduleCampaignAction,
  sendCampaignNowAction,
} from "@/app/campaign-actions";
import { formatDate } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { getChannelStatusesForCompany } from "@/lib/integrations/connections";
import { exampleRender, getCampaignDetail, getCampaignStats, listDeliveries } from "@/lib/campaigns";
import { AppError } from "@/lib/errors";
import type { CampaignChannel, DeliveryStatus } from "@/db/schema";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function toLocalInputValue(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export default async function CampanhaDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const scope = await getScope();
  const canEdit = scope.role === "admin" || scope.role === "operator";

  const deliveryChannel = (first(sp.channel) || undefined) as CampaignChannel | undefined;
  const deliveryStatus = (first(sp.status) || undefined) as DeliveryStatus | undefined;
  const pageNum = Math.max(1, Number(first(sp.page) ?? "1") || 1);
  const limit = 25;

  let campaign, company, niche, stats, deliveries, example;
  try {
    const detail = await getCampaignDetail(id);
    campaign = detail.campaign;
    company = detail.company;
    niche = detail.niche;
    [stats, deliveries, example] = await Promise.all([
      getCampaignStats(id),
      listDeliveries(id, { channel: deliveryChannel, status: deliveryStatus, page: pageNum, limit }),
      campaign.enqueuedAt ? Promise.resolve(null) : exampleRender(campaign),
    ]);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) {
      return (
        <div className="card-panel mx-auto max-w-xl p-6 text-center">
          <p className="font-semibold">Campanha não encontrada</p>
          <p className="mt-1 text-sm text-zinc-400">Ela pode ter sido excluída.</p>
          <Link href="/campaigns" className="btn-primary-native mt-4">Voltar para campanhas</Link>
        </div>
      );
    }
    console.error("[campaigns/[id]]", err);
    return <DbErrorPanel />;
  }

  if (scope.companyId && campaign.companyId !== scope.companyId) {
    return (
      <div className="card-panel mx-auto max-w-xl p-6 text-center">
        <p className="font-semibold">Acesso restrito</p>
        <p className="mt-1 text-sm text-zinc-400">Esta campanha pertence a outra empresa.</p>
        <Link href="/campaigns" className="btn-primary-native mt-4">Voltar para campanhas</Link>
      </div>
    );
  }

  const notice = first(sp.notice);
  const errorNotice = first(sp.error);
  const channels = campaign.channels ?? [];
  const channelConfig = (await getChannelStatusesForCompany(campaign.companyId).catch(() => [])).filter((c) =>
    channels.includes(c.channel),
  );
  const simulatedChannels = channelConfig.filter((c) => !c.configured);
  const editable = !campaign.enqueuedAt && (campaign.status === "draft" || campaign.status === "scheduled");
  const sendConfirm =
    `Enviar esta campanha agora para a audiencia atual (${campaign.audienceCount} lead(s), ${channels.length} canal(is))?` +
    (simulatedChannels.length
      ? `\n\nAtencao: ${simulatedChannels.map((c) => CHANNEL_META[c.channel].label).join(", ")} sem credencial = envio SIMULADO (registrado, nao entregue de verdade).`
      : "");

  const audience = campaign.audience ?? {};
  const audienceParts: string[] = [
    `Empresa: ${company?.name ?? "—"}`,
    `Nicho: ${niche?.name ?? "todos"}`,
  ];
  if (audience.status) audienceParts.push(`etapa ${audience.status}`);
  if (audience.source) audienceParts.push(`origem ${audience.source}`);
  if (audience.q) audienceParts.push(`busca "${audience.q}"`);
  if (audience.min_score != null) audienceParts.push(`score ≥ ${audience.min_score}`);
  if (Array.isArray(audience.lead_ids) && audience.lead_ids.length) {
    audienceParts.push(`${audience.lead_ids.length} lead(s) especifico(s)`);
  }

  const progressBase = Math.max(1, stats.total - stats.skipped);
  const progressPct = Math.min(
    100,
    Math.round(((stats.sent + stats.simulated + stats.failed) / progressBase) * 100),
  );

  const deliveriesHref = (p: number) => {
    const u = new URLSearchParams();
    if (deliveryChannel) u.set("channel", deliveryChannel);
    if (deliveryStatus) u.set("status", deliveryStatus);
    u.set("page", String(p));
    return `/campaigns/${id}?${u.toString()}`;
  };

  const statCards = [
    { label: "Pendente", value: stats.pending, className: "text-amber-200" },
    { label: "Enviada", value: stats.sent, className: "text-emerald-200" },
    { label: "Simulada", value: stats.simulated, className: "text-violet-200" },
    { label: "Falhou", value: stats.failed, className: "text-red-200" },
    { label: "Ignorada", value: stats.skipped, className: "text-zinc-400" },
  ];

  return (
    <div className="space-y-5">
      <div>
        <Link href="/campaigns" className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-300 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Campanhas
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <Megaphone className="h-4 w-4" aria-hidden />
            </span>
            <span className="min-w-0">{campaign.name}</span>
          </h1>
          <CampaignStatusChip status={campaign.status} />
          <span className="flex flex-wrap gap-1">
            {channels.map((ch) => (
              <ChannelChip key={ch} channel={ch} />
            ))}
          </span>
        </div>
        {campaign.description && <p className="mt-1 text-sm text-zinc-400">{campaign.description}</p>}
        <p className="mt-1 text-sm text-zinc-500">
          {audienceParts.join(" · ")}
          {campaign.createdBy ? ` · criada por ${campaign.createdBy}` : ""}
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>
      )}
      {errorNotice && (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">{errorNotice}</div>
      )}
      {simulatedChannels.length > 0 && ["draft", "scheduled", "sending", "paused"].includes(campaign.status) && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Modo simulado para {simulatedChannels.map((c) => CHANNEL_META[c.channel].label).join(", ")}: sem credencial
          configurada no .env, as entregas serão registradas como <strong>simuladas</strong> (não enviadas de verdade).
          Conecte um provedor em <Link href="/integrations" className="font-medium text-blue-300 underline">Integrações</Link> para envio real.
        </div>
      )}

      {/* Acoes */}
      {canEdit && (
        <section className="card-panel space-y-4 p-5">
          <h2 className="text-sm font-bold tracking-wide text-zinc-200 uppercase">Envio e ciclo de vida</h2>
          <div className="flex flex-wrap items-center gap-2">
            {(campaign.status === "draft" || campaign.status === "scheduled" || campaign.status === "sending") && (
              <CampaignActionForm
                action={sendCampaignNowAction}
                campaignId={id}
                confirmText={sendConfirm}
                submitLabel={campaign.status === "sending" ? "Continuar envio (próximo lote)" : "Enviar agora"}
                className="btn-primary-native"
              />
            )}
            {campaign.status === "paused" && (
              <CampaignActionForm
                action={resumeCampaignAction}
                campaignId={id}
                confirmText="Retomar o envio desta campanha?"
                submitLabel="Retomar envio"
                className="btn-primary-native"
              />
            )}
            {campaign.status === "sending" && (
              <CampaignActionForm
                action={pauseCampaignAction}
                campaignId={id}
                submitLabel="Pausar envio"
                className="btn-ghost-native"
              />
            )}
            {(campaign.status === "failed" || (campaign.status === "completed" && stats.failed > 0)) && (
              <CampaignActionForm
                action={retryFailedCampaignAction}
                campaignId={id}
                confirmText={`Reenviar as ${stats.failed} entrega(s) que falharam?`}
                submitLabel="Reenviar falhas"
                className="btn-ghost-native"
              />
            )}
            {["draft", "scheduled", "sending", "paused"].includes(campaign.status) && (
              <CampaignActionForm
                action={cancelCampaignAction}
                campaignId={id}
                confirmText="Cancelar esta campanha? Entregas pendentes serao ignoradas e os envios ja feitos nao sao desfeitos."
                submitLabel="Cancelar campanha"
                className="btn-danger-native"
              />
            )}
            {editable && (
              <Link href={`/campaigns/${id}/editar`} className="btn-ghost-native">
                <Pencil className="h-4 w-4" aria-hidden /> Editar
              </Link>
            )}
            {editable && (
              <Link href={`/campaigns/${id}/editor`} className="btn-ghost-native">
                <Pencil className="h-4 w-4" aria-hidden /> Editor de e-mail
              </Link>
            )}
            <CampaignActionForm
              action={duplicateCampaignAction}
              campaignId={id}
              submitLabel="Duplicar"
              className="btn-ghost-native"
            />
            {(campaign.status === "draft" || campaign.status === "cancelled") && (
              <CampaignActionForm
                action={deleteCampaignAction}
                campaignId={id}
                confirmText="Excluir esta campanha definitivamente?"
                submitLabel="Excluir"
                className="btn-ghost-native text-red-300 hover:bg-red-400/10"
              />
            )}
          </div>
          {editable && (
            <div className="border-t border-white/[0.06] pt-4">
              <ScheduleCampaignForm
                action={scheduleCampaignAction}
                campaignId={id}
                defaultValue={toLocalInputValue(campaign.scheduledAt)}
              />
              <p className="mt-1.5 text-xs text-zinc-500">
                Agendamento exige o dispatch externo (cron) para disparar sozinho; sem cron, use “Enviar agora” no horário.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Resumo / stats */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resumo da campanha">
        <div className="card-panel px-4 py-3">
          <p className="text-xs font-medium text-zinc-400">Público</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{campaign.audienceCount} lead(s)</p>
          <p className="text-[11px] text-zinc-500">× {channels.length} canal(is) = {campaign.audienceCount * channels.length} entrega(s) máx.</p>
        </div>
        <div className="card-panel px-4 py-3">
          <p className="text-xs font-medium text-zinc-400">Status / agendamento</p>
          <div className="mt-1"><CampaignStatusChip status={campaign.status} /></div>
          <p className="mt-1 text-[11px] text-zinc-500">
            {campaign.scheduledAt ? `agendada para ${formatDate(campaign.scheduledAt)}` : "sem agendamento"}
          </p>
        </div>
        <div className="card-panel px-4 py-3 sm:col-span-2">
          <p className="text-xs font-medium text-zinc-400">Entregas ({stats.total})</p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
            {statCards.map((s) => (
              <span key={s.label} className={s.className}>
                {s.value} {s.label.toLowerCase()}(s)
              </span>
            ))}
          </p>
          {stats.total > 0 && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>
      </section>

      {/* Templates + previa */}
      <section className="space-y-3" aria-label="Mensagens">
        <h2 className="text-base font-bold">Mensagens por canal</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {CAMPAIGN_CHANNELS_ORDER.filter((ch) => channels.includes(ch)).map((ch) => {
            const tpl = campaign.templates?.[ch];
            const cfg = channelConfig.find((c) => c.channel === ch);
            return (
              <div key={ch} className="card-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ChannelChip channel={ch} />
                  {cfg && (
                    <span className={`text-[11px] font-medium ${cfg.configured ? "text-emerald-300" : "text-amber-300"}`}>
                      {cfg.configured ? cfg.detail : `Simulado — ${cfg.detail}`}
                    </span>
                  )}
                </div>
                {ch === "email" && (
                  <p className="mt-3 text-sm">
                    <span className="text-zinc-500">Assunto: </span>
                    <strong>{tpl?.subject || "—"}</strong>
                  </p>
                )}
                {ch === "email" && tpl?.html ? (
                  <div className="mt-3">
                    <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">
                      Prévia HTML {tpl.blocks ? "(editor visual)" : ""}
                    </p>
                    <iframe title={`Prévia do e-mail — ${campaign.name}`} srcDoc={tpl.html} sandbox="" className="h-80 w-full rounded-xl border border-white/10 bg-white" />
                  </div>
                ) : (
                  <pre className="mt-2 text-sm whitespace-pre-wrap text-zinc-200">{tpl?.body ?? "—"}</pre>
                )}
                {example?.rendered[ch] && (
                  <div className="mt-3 rounded-xl border border-blue-400/20 bg-blue-400/[0.06] p-3">
                    <p className="text-[11px] font-semibold tracking-wide text-blue-300 uppercase">
                      Prévia para {example.lead.name}
                    </p>
                    {ch === "email" && example.rendered[ch]?.subject && (
                      <p className="mt-1 text-sm font-medium">{example.rendered[ch]?.subject}</p>
                    )}
                    <pre className="mt-1 text-sm whitespace-pre-wrap text-zinc-100">{example.rendered[ch]?.body}</pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {!campaign.enqueuedAt && !example && (
          <p className="text-sm text-zinc-500">Nenhum lead na audiência atual — a prévia de exemplo aparece quando houver público.</p>
        )}
      </section>

      {/* Entregas */}
      <section className="space-y-3" aria-label="Entregas">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-base font-bold">
            Entregas <span className="text-sm font-medium text-zinc-400">({deliveries.total})</span>
          </h2>
          <form method="get" action={`/campaigns/${id}`} className="flex flex-wrap items-end gap-2">
            <div>
              <label className="field-label" htmlFor="d-channel">Canal</label>
              <select id="d-channel" name="channel" defaultValue={deliveryChannel ?? ""} className="field-input w-auto">
                <option value="">Todos</option>
                {CAMPAIGN_CHANNELS_ORDER.map((ch) => (
                  <option key={ch} value={ch}>{CHANNEL_META[ch].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="d-status">Status</label>
              <select id="d-status" name="status" defaultValue={deliveryStatus ?? ""} className="field-input w-auto">
                <option value="">Todos</option>
                <option value="pending">Pendente</option>
                <option value="sent">Enviada</option>
                <option value="simulated">Simulada</option>
                <option value="failed">Falhou</option>
                <option value="skipped">Ignorada</option>
              </select>
            </div>
            <button type="submit" className="btn-ghost-native">Filtrar</button>
          </form>
        </div>

        <div className="card-panel overflow-hidden">
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-800/50 text-left text-xs tracking-wide text-zinc-400 uppercase">
                  <th className="px-4 py-3 font-semibold">Lead</th>
                  <th className="px-4 py-3 font-semibold">Canal</th>
                  <th className="px-4 py-3 font-semibold">Destinatário</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Provedor</th>
                  <th className="px-4 py-3 font-semibold">Tent.</th>
                  <th className="px-4 py-3 font-semibold">Erro</th>
                  <th className="px-4 py-3 font-semibold">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {deliveries.items.map((d) => (
                  <tr key={d.id} className="hover:bg-zinc-800/70">
                    <td className="px-4 py-3">
                      <Link href={`/leads/${d.leadId}`} className="font-medium text-zinc-50 hover:text-blue-200 hover:underline">
                        {d.leadName}
                      </Link>
                      <p className="text-xs text-zinc-500">{d.leadEmail ?? d.leadPhone ?? "—"}</p>
                    </td>
                    <td className="px-4 py-3"><ChannelChip channel={d.channel} /></td>
                    <td className="max-w-44 px-4 py-3 font-mono text-xs break-all text-zinc-300">{d.recipient || "—"}</td>
                    <td className="px-4 py-3"><DeliveryStatusChip status={d.status} /></td>
                    <td className="px-4 py-3 text-xs text-zinc-400">{d.provider ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{d.attempts}</td>
                    <td className="max-w-56 px-4 py-3 text-xs text-red-300">
                      <span className="line-clamp-2" title={d.error ?? undefined}>{d.error ?? "—"}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(d.sentAt ?? d.createdAt)}</td>
                  </tr>
                ))}
                {deliveries.items.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-zinc-400">
                      {campaign.enqueuedAt
                        ? "Nenhuma entrega com estes filtros."
                        : "Nenhuma entrega ainda — envie a campanha para enfileirar os destinatários."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-between text-sm">
          <span className="text-zinc-400">Página {deliveries.page} de {deliveries.pages}</span>
          <div className="flex gap-2">
            {deliveries.page > 1 ? (
              <Link href={deliveriesHref(deliveries.page - 1)} className="btn-ghost-native">← Anterior</Link>
            ) : (
              <span className="btn-ghost-native opacity-50">← Anterior</span>
            )}
            {deliveries.page < deliveries.pages ? (
              <Link href={deliveriesHref(deliveries.page + 1)} className="btn-ghost-native">Próxima →</Link>
            ) : (
              <span className="btn-ghost-native opacity-50">Próxima →</span>
            )}
          </div>
        </div>
      </section>

      <p className="text-xs text-zinc-500">
        API: <span className="font-mono">POST /api/v1/campaigns/:id/send</span> · cron:{" "}
        <span className="font-mono">POST /api/v1/campaigns/dispatch</span> (ver tela Integrações / API).
      </p>
    </div>
  );
}
