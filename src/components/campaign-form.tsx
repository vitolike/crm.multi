"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle } from "@heroui/react";
import { Info } from "lucide-react";
import type { Campaign, CampaignChannel } from "@/db/schema";
import {
  createCampaignAction,
  previewAudienceAction,
  updateCampaignAction,
  type FormState,
} from "@/app/campaign-actions";
import { CAMPAIGN_CHANNELS_ORDER, CHANNEL_META } from "@/components/campaign-badges";
import type { ChannelConfigStatus } from "@/lib/campaign-providers";
import { campaignAudienceSchema, campaignBaseSchema } from "@/lib/validators";
import { FieldError, FieldHelp, WizardShell, type WizardFieldErrors, type WizardStepDef } from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";

interface CampaignFormProps {
  companies: { id: string; name: string }[];
  niches: { id: string; name: string; stages: { key: string; label: string }[] }[];
  initial?: Campaign;
  defaultCompanyId?: string;
  defaultNicheId?: string;
  channelConfig?: ChannelConfigStatus[];
}

const initialState: FormState = {};

const VARIABLES: { token: string; label: string }[] = [
  { token: "{{nome}}", label: "Nome" },
  { token: "{{primeiro_nome}}", label: "1º nome" },
  { token: "{{email}}", label: "E-mail" },
  { token: "{{telefone}}", label: "Telefone" },
  { token: "{{empresa}}", label: "Empresa" },
  { token: "{{nicho}}", label: "Nicho" },
  { token: "{{status}}", label: "Etapa" },
  { token: "{{score}}", label: "Score" },
  { token: "{{player_id}}", label: "metadata.*" },
];

type TemplateState = Record<CampaignChannel, { subject: string; body: string }>;

const emptyTemplates = (): TemplateState => ({
  whatsapp: { subject: "", body: "" },
  email: { subject: "", body: "" },
  sms: { subject: "", body: "" },
  telegram: { subject: "", body: "" },
  voice: { subject: "", body: "" },
});

function toLocalInputValue(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

interface Preview {
  total: number;
  byChannel: Record<CampaignChannel, number>;
  sample: { id: string; name: string }[];
}

function errorsFromZod(result: { success: boolean; error?: { issues: { path?: (string | number)[]; message: string }[] } }): WizardFieldErrors {
  if (result.success || !result.error) return {};
  const out: WizardFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path?.[0] != null ? String(issue.path[0]) : "";
    if (field && !(field in out)) out[field] = issue.message;
  }
  return out;
}

export function CampaignForm({
  companies,
  niches,
  initial,
  defaultCompanyId,
  defaultNicheId,
  channelConfig,
}: CampaignFormProps) {
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(
    isEdit ? updateCampaignAction : createCampaignAction,
    initialState,
  );
  const formRef = useRef<HTMLFormElement | null>(null);

  const [companyId, setCompanyId] = useState(initial?.companyId ?? defaultCompanyId ?? companies[0]?.id ?? "");
  const [nicheId, setNicheId] = useState(initial?.nicheId ?? defaultNicheId ?? "");
  const [channels, setChannels] = useState<CampaignChannel[]>(
    initial?.channels?.length ? initial.channels : ["whatsapp"],
  );
  const [templates, setTemplates] = useState<TemplateState>(() => {
    const base = emptyTemplates();
    if (initial?.templates) {
      for (const ch of CAMPAIGN_CHANNELS_ORDER) {
        const tpl = initial.templates[ch];
        if (tpl) base[ch] = { subject: tpl.subject ?? "", body: tpl.body ?? "" };
      }
    }
    return base;
  });
  const [audienceStatus, setAudienceStatus] = useState(initial?.audience?.status ?? "");
  const [audienceSource, setAudienceSource] = useState(initial?.audience?.source ?? "");
  const [audienceQ, setAudienceQ] = useState(initial?.audience?.q ?? "");
  const [minScore, setMinScore] = useState(initial?.audience?.min_score != null ? String(initial.audience.min_score) : "");
  const [scheduledAt, setScheduledAt] = useState(toLocalInputValue(initial?.scheduledAt));
  // Destino escolhido na Revisao: rascunho (padrao) ou agendar. "Criar" nunca envia.
  const [scheduleChosen, setScheduleChosen] = useState(Boolean(initial?.scheduledAt));

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [reviewMeta, setReviewMeta] = useState<{ name: string; description: string }>({ name: initial?.name ?? "", description: initial?.description ?? "" });

  // Etapas do filtro: nicho escolhido ou uniao de todos
  const stageOptions = useMemo(() => {
    const map = new Map<string, string>();
    const source = nicheId ? niches.filter((n) => n.id === nicheId) : niches;
    for (const n of source) for (const s of n.stages ?? []) if (!map.has(s.key)) map.set(s.key, s.label);
    return [...map.entries()];
  }, [niches, nicheId]);

  // Previa da audiencia (debounce) — reutilizada do formulario original, sem mudanca de comportamento.
  useEffect(() => {
    if (!companyId) {
      setPreview(null);
      return;
    }
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result = await previewAudienceAction({
          company_id: companyId,
          niche_id: nicheId || null,
          audience: {
            status: audienceStatus || null,
            source: audienceSource || null,
            q: audienceQ || null,
            min_score: minScore ? Number(minScore) : null,
          },
        });
        setPreview(result as Preview);
      } catch {
        setPreview(null);
      } finally {
        setPreviewLoading(false);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [companyId, nicheId, audienceStatus, audienceSource, audienceQ, minScore]);

  const toggleChannel = (ch: CampaignChannel, checked: boolean) => {
    setChannels((prev) => {
      if (checked) return prev.includes(ch) ? prev : [...prev, ch];
      if (prev.length <= 1) return prev; // mantem ao menos um canal
      return prev.filter((c) => c !== ch);
    });
  };

  const setTemplateField = (ch: CampaignChannel, field: "subject" | "body", value: string) => {
    setTemplates((prev) => ({ ...prev, [ch]: { ...prev[ch], [field]: value } }));
  };

  const insertVariable = (ch: CampaignChannel, token: string) => {
    setTemplates((prev) => {
      const body = prev[ch].body;
      const next = !body ? `${token} ` : body.endsWith(" ") || body.endsWith("\n") ? `${body}${token} ` : `${body} ${token} `;
      return { ...prev, [ch]: { ...prev[ch], body: next } };
    });
  };

  const configByChannel = new Map((channelConfig ?? []).map((c) => [c.channel, c]));
  const selectedChannels = CAMPAIGN_CHANNELS_ORDER.filter((ch) => channels.includes(ch));

  const steps: WizardStepDef[] = useMemo(
    () => [
      { id: "dados", title: "Dados", description: "Identifique a campanha. Criar salva como rascunho ou agendada — nada é enviado ainda." },
      { id: "canais", title: "Canais", description: "Escolha onde a campanha será entregue. Cada canal tem uma mensagem própria." },
      ...selectedChannels.map((ch) => ({
        id: `msg-${ch}`,
        title: `Mensagem · ${CHANNEL_META[ch].label}`,
        description: `Escreva a mensagem de ${CHANNEL_META[ch].label}. Variáveis são preenchidas por lead no envio.`,
      })),
      { id: "publico", title: "Público", description: "Quem recebe: leads da empresa/nicho que atendem aos filtros." },
      { id: "revisao", title: "Revisão", description: "Confira canais, mensagens e público antes de confirmar." },
    ],
    // selectedChannels derivado de `channels` (estado); deps via string estavel evita loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channels.join(",")],
  );

  const fieldStepMap = useMemo(() => {
    const map: Record<string, string> = {
      name: "dados",
      company_id: "dados",
      niche_id: "dados",
      description: "dados",
      channels: "canais",
      channel: "canais",
      templates: selectedChannels[0] ? `msg-${selectedChannels[0]}` : "canais",
      audience_status: "publico",
      audience_source: "publico",
      audience_q: "publico",
      audience_min_score: "publico",
      scheduled_at: "revisao",
    };
    for (const ch of CAMPAIGN_CHANNELS_ORDER) {
      map[`tpl_${ch}_body`] = `msg-${ch}`;
      map[`tpl_${ch}_subject`] = `msg-${ch}`;
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels.join(",")]);

  // Rascunho local (somente na criacao). Templates/audiencia NAO sao segredos: podem ir ao rascunho.
  const draft = useWizardDraft({ draftKey: isEdit ? null : "crm-multi:campaign:nova:v1", formRef });

  // Sincroniza estados controlados apos restaurar o rascunho (restore escreve no DOM).
  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const fd = new FormData(formRef.current);
    const get = (k: string) => {
      const v = fd.get(k);
      return typeof v === "string" ? v : "";
    };
    if (get("company_id")) setCompanyId(get("company_id"));
    setNicheId(get("niche_id"));
    const restoredChannels = fd
      .getAll("channel")
      .filter((v): v is CampaignChannel => typeof v === "string" && (CAMPAIGN_CHANNELS_ORDER as string[]).includes(v));
    if (restoredChannels.length) setChannels(restoredChannels);
    setTemplates((prev) => {
      const next = { ...prev };
      for (const ch of CAMPAIGN_CHANNELS_ORDER) {
        next[ch] = { subject: get(`tpl_${ch}_subject`), body: get(`tpl_${ch}_body`) };
        if (!next[ch].body && prev[ch].body) next[ch] = prev[ch];
      }
      return next;
    });
    setAudienceStatus(get("audience_status"));
    setAudienceSource(get("audience_source"));
    setAudienceQ(get("audience_q"));
    setMinScore(get("audience_min_score"));
    if (get("scheduled_at")) {
      setScheduledAt(get("scheduled_at"));
      setScheduleChosen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  const validateById = (stepId: string, form: HTMLFormElement): WizardFieldErrors => {
    const fd = new FormData(form);
    const get = (k: string) => {
      const v = fd.get(k);
      return typeof v === "string" ? v : "";
    };
    if (stepId === "dados") {
      return errorsFromZod(
        campaignBaseSchema
          .pick({ name: true, company_id: true, niche_id: true, description: true })
          .safeParse({ name: get("name"), company_id: companyId, niche_id: nicheId || null, description: get("description") || undefined }),
      );
    }
    if (stepId === "canais") {
      return channels.length ? {} : { channel: "Selecione ao menos um canal de envio." };
    }
    if (stepId.startsWith("msg-")) {
      const ch = stepId.slice("msg-".length) as CampaignChannel;
      const errs: WizardFieldErrors = {};
      if (ch === "email" && !templates.email.subject.trim()) {
        errs.tpl_email_subject = "Informe o assunto do e-mail.";
      }
      if (!templates[ch].body.trim()) {
        errs[`tpl_${ch}_body`] = `Escreva a mensagem de ${CHANNEL_META[ch].label} (não pode ficar vazia).`;
      } else if (templates[ch].body.length > 10000) {
        errs[`tpl_${ch}_body`] = "Mensagem muito longa (máximo de 10.000 caracteres).";
      }
      return errs;
    }
    if (stepId === "publico") {
      const result = campaignAudienceSchema.safeParse({
        status: audienceStatus || null,
        source: audienceSource || null,
        q: audienceQ || null,
        min_score: minScore ? Number(minScore) : null,
      });
      const errs = errorsFromZod(result);
      if (errs.min_score) {
        errs.audience_min_score = "Score mínimo entre 0 e 100.";
        delete errs.min_score;
      }
      return errs;
    }
    if (stepId === "revisao") {
      // Validacao completa (sincrona): roda todas as etapas; shell salta a do 1o erro.
      for (const s of steps.filter((x) => x.id !== "revisao")) {
        const errs = validateById(s.id, form);
        if (Object.keys(errs).length) return errs;
      }
      if (scheduleChosen && !scheduledAt) {
        return { scheduled_at: "Escolha a data/hora do agendamento — ou volte ao rascunho." };
      }
    }
    return {};
  };

  const handleStepChange = (index: number, stepId: string) => {
    if (!isEdit) draft.recordStep(index);
    if (stepId === "revisao" && formRef.current) {
      const fd = new FormData(formRef.current);
      const get = (k: string) => {
        const v = fd.get(k);
        return typeof v === "string" ? v : "";
      };
      setReviewMeta({ name: get("name"), description: get("description") });
    }
  };

  const draftIndicator = !isEdit && draft.savedAt ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
      <Info className="h-3.5 w-3.5" aria-hidden />
      {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Salvo às ${formatDraftTime(draft.savedAt)} neste navegador`}
    </span>
  ) : null;

  const renderMessagePanel = (ch: CampaignChannel) => {
    const meta = CHANNEL_META[ch];
    const Icon = meta.icon;
    const cfg = configByChannel.get(ch);
    return (
      <div key={`msg-${ch}`} className="space-y-3">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Icon className="h-4 w-4 text-blue-300" aria-hidden />
          <strong>{meta.label}</strong>
          {cfg && (
            <span className={`text-[11px] font-medium ${cfg.configured ? "text-emerald-300" : "text-amber-300"}`}>
              {cfg.configured ? "· Configurado — envio real" : "· Sem credencial — modo simulado"}
            </span>
          )}
        </p>
        {ch === "email" && (
          <div>
            <label className="field-label" htmlFor="tpl_email_subject">
              Assunto <span className="text-red-300">*</span>
            </label>
            <input
              id="tpl_email_subject"
              name="tpl_email_subject"
              maxLength={200}
              className="field-input"
              placeholder="Seu bônus chegou, {{primeiro_nome}}!"
              value={templates.email.subject}
              onChange={(e) => setTemplateField("email", "subject", e.target.value)}
              aria-describedby={undefined}
            />
            <FieldError name="tpl_email_subject" />
          </div>
        )}
        <div>
          <label className="field-label" htmlFor={`tpl_${ch}_body`}>
            Mensagem <span className="text-red-300">*</span>
          </label>
          <textarea
            id={`tpl_${ch}_body`}
            name={`tpl_${ch}_body`}
            rows={ch === "sms" ? 3 : 5}
            maxLength={10000}
            className="field-input"
            placeholder={meta.example}
            value={templates[ch].body}
            onChange={(e) => setTemplateField(ch, "body", e.target.value)}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <span className="text-[11px] text-zinc-500">Inserir nesta mensagem:</span>
            {VARIABLES.map((v) => (
              <button
                key={v.token}
                type="button"
                title={`${v.label} (${v.token})`}
                onClick={() => insertVariable(ch, v.token)}
                className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-blue-200 transition hover:bg-white/[0.12]"
              >
                {v.token}
              </button>
            ))}
            <span className="ml-auto text-[11px] text-zinc-500 tabular-nums">{templates[ch].body.length}/10000</span>
          </div>
          <FieldError name={`tpl_${ch}_body`} />
          {ch === "email" && (
            <p className="mt-1 text-xs text-zinc-500">
              {isEdit ? (
                <>
                  Para layout visual com imagens e botões, use o{" "}
                  <a className="font-medium text-blue-300 underline" href={`/campaigns/${initial!.id}/editor`}>editor de e-mail</a>{" "}
                  (arrastar e soltar). O texto acima vira o fallback texto puro.
                </>
              ) : (
                "Para layout visual com imagens e botões, crie a campanha e abra o editor de e-mail nela — o texto acima vira o fallback texto puro."
              )}
            </p>
          )}
          {ch === "sms" && <p className="mt-1 text-xs text-zinc-500">SMS: mensagens longas custam múltiplos créditos no provedor.</p>}
          {ch === "telegram" && (
            <p className="mt-1 text-xs text-zinc-500">
              Telegram: requer <span className="font-mono">metadata.telegram_chat_id</span> no lead.
            </p>
          )}
          {ch === "whatsapp" && (
            <p className="mt-1 text-xs text-zinc-500">Use o telefone do lead (com DDI/55). Fora da janela de 24h, a Meta exige template aprovado.</p>
          )}
        </div>
      </div>
    );
  };

  const previewPanel = (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-4 text-sm" aria-live="polite">
      {previewLoading ? (
        <p className="text-zinc-400">Calculando público…</p>
      ) : preview ? (
        <>
          <p>
            <strong className="text-base text-zinc-50 tabular-nums">{preview.total}</strong>{" "}
            <span className="text-zinc-300">lead(s) na audiência</span>
            {preview.total === 0 && <span className="text-amber-300"> — ajuste os filtros antes de enviar.</span>}
          </p>
          <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {CAMPAIGN_CHANNELS_ORDER.map((ch) => (
              <span
                key={ch}
                className={`rounded-full border px-2 py-0.5 font-medium ${
                  channels.includes(ch)
                    ? "border-blue-400/40 bg-blue-400/10 text-blue-200"
                    : "border-white/10 bg-white/[0.04] text-zinc-400"
                }`}
              >
                {CHANNEL_META[ch].label}: {preview.byChannel[ch]} com contato
              </span>
            ))}
          </p>
          {preview.sample.length > 0 && (
            <p className="mt-2 truncate text-xs text-zinc-500">Ex.: {preview.sample.map((s) => s.name).join(", ")}</p>
          )}
        </>
      ) : (
        <p className="text-zinc-400">Selecione uma empresa para ver a prévia do público.</p>
      )}
    </div>
  );

  // Um painel por etapa, na MESMA ordem de `steps` (contrato do WizardShell).
  // O input hidden de edicao vai DENTRO do primeiro painel.
  const panels = [
    <div key="dados" className="space-y-4">
      {isEdit && <input type="hidden" name="campaign_id" value={initial!.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="name">
            Nome da campanha <span className="text-red-300">*</span>
          </label>
          <input
            id="name"
            name="name"
            maxLength={160}
            defaultValue={initial?.name ?? ""}
            placeholder="Ex.: Bônus boas-vindas — jogadores novos"
            className="field-input"
          />
          <FieldError name="name" />
        </div>
        <div>
          <label className="field-label" htmlFor="company_id">
            Empresa <span className="text-red-300">*</span>
          </label>
          <select id="company_id" name="company_id" className="field-input" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="" disabled>Selecione…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <FieldHelp>A empresa define de quais leads sairá o público.</FieldHelp>
          <FieldError name="company_id" />
        </div>
        <div>
          <label className="field-label" htmlFor="niche_id">Nicho</label>
          <select id="niche_id" name="niche_id" className="field-input" value={nicheId} onChange={(e) => setNicheId(e.target.value)}>
            <option value="">Todos os nichos da empresa</option>
            {niches.map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
          <FieldHelp>Vazio = todos os nichos vinculados à empresa.</FieldHelp>
          <FieldError name="niche_id" />
        </div>
      </div>
      <div>
        <label className="field-label" htmlFor="description">Descrição interna</label>
        <textarea
          id="description"
          name="description"
          rows={2}
          defaultValue={initial?.description ?? ""}
          placeholder="Objetivo, oferta, observações para a equipe…"
          className="field-input"
        />
        <FieldHelp>Só para a equipe — não aparece para o lead.</FieldHelp>
        <FieldError name="description" />
      </div>
    </div>,

    <div key="canais" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {CAMPAIGN_CHANNELS_ORDER.map((ch) => {
          const meta = CHANNEL_META[ch];
          const Icon = meta.icon;
          const checked = channels.includes(ch);
          const cfg = configByChannel.get(ch);
          return (
            <label
              key={ch}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${
                checked ? "border-blue-400/40 bg-blue-400/[0.07]" : "border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06]"
              }`}
            >
              <input
                type="checkbox"
                name="channel"
                value={ch}
                checked={checked}
                onChange={(e) => toggleChannel(ch, e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-blue-500"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  <Icon className="h-4 w-4 text-blue-300" aria-hidden /> {meta.label}
                </span>
                {cfg && (
                  <span className={`mt-0.5 block text-[11px] font-medium ${cfg.configured ? "text-emerald-300" : "text-amber-300"}`}>
                    {cfg.configured ? "Configurado — envio real" : "Sem credencial — modo simulado"}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
      <FieldHelp>Na próxima etapa você escreve uma mensagem para cada canal marcado. Ao menos um canal é obrigatório.</FieldHelp>
      <FieldError name="channel" />
    </div>,

    ...selectedChannels.map((ch) => renderMessagePanel(ch)),

    <div key="publico" className="space-y-4">
      <p className="text-xs text-zinc-500">
        Leads da empresa/nicho que atendem aos filtros. Leads sem contato para um canal (ou opt-out) são ignorados nesse canal.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="field-label" htmlFor="audience_status">Etapa</label>
          <select id="audience_status" name="audience_status" className="field-input" value={audienceStatus} onChange={(e) => setAudienceStatus(e.target.value)}>
            <option value="">Todas as etapas</option>
            {stageOptions.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
          <FieldError name="audience_status" />
        </div>
        <div>
          <label className="field-label" htmlFor="audience_source">Origem</label>
          <input
            id="audience_source"
            name="audience_source"
            className="field-input"
            placeholder="api, manual, import…"
            value={audienceSource}
            onChange={(e) => setAudienceSource(e.target.value)}
          />
          <FieldError name="audience_source" />
        </div>
        <div>
          <label className="field-label" htmlFor="audience_q">Busca (nome/e-mail/telefone)</label>
          <input id="audience_q" name="audience_q" className="field-input" placeholder="termo…" value={audienceQ} onChange={(e) => setAudienceQ(e.target.value)} />
          <FieldError name="audience_q" />
        </div>
        <div>
          <label className="field-label" htmlFor="audience_min_score">Score mínimo (0–100)</label>
          <input
            id="audience_min_score"
            name="audience_min_score"
            type="number"
            min={0}
            max={100}
            className="field-input"
            placeholder="0"
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
          />
          <FieldError name="audience_min_score" />
        </div>
      </div>
      {previewPanel}
    </div>,

    <div key="revisao" className="space-y-4">
      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        {[
          ["Campanha", reviewMeta.name || initial?.name || "—"],
          ["Empresa", companies.find((c) => c.id === companyId)?.name ?? "—"],
          ["Nicho", nicheId ? niches.find((n) => n.id === nicheId)?.name ?? "—" : "Todos os nichos"],
          ["Canais", selectedChannels.map((ch) => CHANNEL_META[ch].label).join(", ") || "—"],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words text-zinc-100">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        {selectedChannels.map((ch) => {
          const meta = CHANNEL_META[ch];
          const cfg = configByChannel.get(ch);
          return (
            <div key={ch} className="rounded-2xl border border-dashed border-zinc-700 p-4 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {meta.label}
                {cfg && (
                  <span className={`text-[11px] font-medium ${cfg.configured ? "text-emerald-300" : "text-amber-300"}`}>
                    {cfg.configured ? "Configurado — envio real" : "Sem credencial — modo simulado"}
                  </span>
                )}
              </p>
              {ch === "email" && (
                <p className="mt-1 text-xs text-zinc-400">
                  Assunto: <span className="text-zinc-200">{templates.email.subject || "—"}</span>
                </p>
              )}
              <p className="mt-1 text-xs whitespace-pre-wrap text-zinc-300">{templates[ch].body || "—"}</p>
            </div>
          );
        })}
      </div>

      {previewPanel}
      {preview && preview.total === 0 && (
        <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          Nenhum lead atende aos filtros agora. Você pode salvar como rascunho e enviar depois, quando houver público — ou voltar à etapa de público e ajustar os filtros.
        </p>
      )}

      <fieldset className="space-y-3">
        <legend className="field-label">O que acontece ao confirmar?</legend>
        <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 ${!scheduleChosen ? "border-blue-400/40 bg-blue-400/[0.07]" : "border-white/[0.08] bg-white/[0.03]"}`}>
          <input type="radio" name="destination" value="draft" checked={!scheduleChosen} onChange={() => setScheduleChosen(false)} className="mt-0.5 h-4 w-4 accent-blue-500" />
          <span>
            <span className="block text-sm font-semibold">Salvar como rascunho</span>
            <span className="block text-xs text-zinc-400">Criar não envia nada. Envie ou agende depois, na tela da campanha.</span>
          </span>
        </label>
        <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 ${scheduleChosen ? "border-blue-400/40 bg-blue-400/[0.07]" : "border-white/[0.08] bg-white/[0.03]"}`}>
          <input type="radio" name="destination" value="schedule" checked={scheduleChosen} onChange={() => setScheduleChosen(true)} className="mt-0.5 h-4 w-4 accent-blue-500" />
          <span>
            <span className="block text-sm font-semibold">Agendar envio</span>
            <span className="block text-xs text-zinc-400">A campanha fica agendada e dispara na data/hora escolhida.</span>
          </span>
        </label>
        {scheduleChosen && (
          <div className="max-w-xs">
            <label className="field-label" htmlFor="scheduled_at">
              Data e hora <span className="text-red-300">*</span>
            </label>
            <input id="scheduled_at" name="scheduled_at" type="datetime-local" className="field-input" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
            <FieldError name="scheduled_at" />
          </div>
        )}
        {/* Mantem o campo no envio mesmo no modo rascunho (vazio = sem agendamento). */}
        {!scheduleChosen && <input type="hidden" name="scheduled_at" value="" />}
      </fieldset>
    </div>,
  ];

  return (
    <>
      {state.error && !state.fieldErrors && (
        <Alert status="danger" className="mb-5">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível salvar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}

      <WizardShell
        steps={steps}
        action={formAction}
        formRef={formRef}
        validateStep={validateById}
        fieldStepMap={fieldStepMap}
        serverErrors={state.fieldErrors}
        submitError={state.error}
        analyticsFormId="campaign"
        initialStep={draft.restoredStep}
        submitLabel={isEdit ? "Salvar alterações" : "Criar campanha"}
        pending={pending}
        pendingLabel="Salvando…"
        cancelHref={isEdit ? `/campaigns/${initial!.id}` : "/campaigns"}
        draftIndicator={draftIndicator}
        onSaveDraft={isEdit ? undefined : () => draft.saveNow()}
        onStepChange={handleStepChange}
        onSubmitConfirmed={() => {
          if (!isEdit) draft.clearDraft();
        }}
      >
        {panels}
      </WizardShell>
      <p className="mt-3 text-xs text-zinc-500">
        Criar não envia nada: o envio acontece na tela da campanha (Enviar agora / Agendar).
      </p>
    </>
  );
}
