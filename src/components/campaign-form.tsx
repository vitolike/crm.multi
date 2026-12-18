"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIndicator,
  AlertTitle,
} from "@heroui/react";
import type { Campaign, CampaignChannel } from "@/db/schema";
import {
  createCampaignAction,
  previewAudienceAction,
  updateCampaignAction,
  type FormState,
} from "@/app/campaign-actions";
import { CAMPAIGN_CHANNELS_ORDER, CHANNEL_META } from "@/components/campaign-badges";
import type { ChannelConfigStatus } from "@/lib/campaign-providers";
import { PROVIDERS } from "@/lib/integrations/registry";
import {
  campaignAudienceSchema,
  campaignBaseSchema,
} from "@/lib/validators";
import {
  FieldError,
  FieldHelp,
  WizardShell,
  type WizardFieldErrors,
  type WizardStepDef,
} from "@/components/wizard/wizard-shell";
import { formatDraftTime, useWizardDraft } from "@/components/wizard/use-wizard-draft";
import { EmailEditor } from "@/components/email/email-editor";
import type { EmailDocument } from "@/lib/email/blocks";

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

type TemplateField = { subject: string; body: string };
type TemplateState = Record<CampaignChannel, TemplateField>;

const emptyTemplates = (): TemplateState => ({
  whatsapp: { subject: "", body: "" },
  email: { subject: "", body: "" },
  sms: { subject: "", body: "" },
  telegram: { subject: "", body: "" },
  voice: { subject: "", body: "" },
});

const EMPTY_DOC: EmailDocument = {
  version: 1,
  backgroundColor: "#ffffff",
  pageBackgroundColor: "#f3f4f6",
  blocks: [],
};

function toLocalInputValue(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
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

  /* ------------------------------------------------------ dados da campanha */
  const [companyId, setCompanyId] = useState(initial?.companyId ?? defaultCompanyId ?? companies[0]?.id ?? "");
  const [nicheId, setNicheId] = useState(initial?.nicheId ?? defaultNicheId ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");

  /* -------------------------------------------------------------- canais */
  const [channels, setChannels] = useState<CampaignChannel[]>(
    initial?.channels?.length ? initial.channels : ["whatsapp"],
  );

  /* ----------------------------------------------------------- conteúdo */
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

  /* editor visual de e-mail (rascunho local durante a criação) */
  const [emailDoc, setEmailDoc] = useState<EmailDocument>(EMPTY_DOC);
  const [emailSubject, setEmailSubject] = useState(initial?.templates?.email?.subject ?? "");
  const [emailPreheader, setEmailPreheader] = useState(initial?.templates?.email?.preheader ?? "");
  const [emailSettings, setEmailSettings] = useState<{ provider: string; from_email: string; from_name: string; reply_to: string }>({
    provider: "",
    from_email: "",
    from_name: "",
    reply_to: "",
  });
  const [emailEditorSaved, setEmailEditorSaved] = useState(false);

  /* guarda o rascunho de e-mail no sessionStorage para o editor ler após criar */
  const saveEmailDraftToStorage = () => {
    try {
      sessionStorage.setItem(
        "crm-multi:email-draft",
        JSON.stringify({
          document: emailDoc,
          subject: emailSubject,
          preheader: emailPreheader,
          settings: emailSettings,
        }),
      );
    } catch {
      // sessionStorage indisponível: ignora silenciosamente.
    }
  };

  const setTemplateField = (ch: CampaignChannel, field: "subject" | "body", value: string) => {
    setTemplates((prev) => ({ ...prev, [ch]: { ...prev[ch], [field]: value } }));
  };

  const insertVariable = (ch: CampaignChannel, token: string) => {
    setTemplates((prev) => {
      const body = prev[ch].body;
      const next = !body
        ? `${token} `
        : body.endsWith(" ") || body.endsWith("\n")
          ? `${body}${token} `
          : `${body} ${token} `;
      return { ...prev, [ch]: { ...prev[ch], body: next } };
    });
  };

  const toggleChannel = (ch: CampaignChannel, checked: boolean) => {
    setChannels((prev) => {
      if (checked) return prev.includes(ch) ? prev : [...prev, ch];
      if (prev.length <= 1) return prev; // mantem ao menos um canal
      return prev.filter((c) => c !== ch);
    });
  };

  /* ------------------------------------------------------------ audiência */
  const [audienceStatus, setAudienceStatus] = useState(initial?.audience?.status ?? "");
  const [audienceSource, setAudienceSource] = useState(initial?.audience?.source ?? "");
  const [audienceQ, setAudienceQ] = useState(initial?.audience?.q ?? "");
  const [minScore, setMinScore] = useState(initial?.audience?.min_score != null ? String(initial.audience.min_score) : "");

  const [scheduledAt, setScheduledAt] = useState(toLocalInputValue(initial?.scheduledAt));
  /* "Criar" nunca envia: rascunho (padrão) ou agendar. */
  const [scheduleChosen, setScheduleChosen] = useState(Boolean(initial?.scheduledAt));

  const [preview, setPreview] = useState<{ total: number; byChannel: Record<CampaignChannel, number>; sample: { id: string; name: string }[] } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [reviewMeta, setReviewMeta] = useState<{ name: string; description: string }>({ name: initial?.name ?? "", description: initial?.description ?? "" });

  const stageOptions = useMemo(() => {
    const map = new Map<string, string>();
    const source = nicheId ? niches.filter((n) => n.id === nicheId) : niches;
    for (const n of source) for (const s of n.stages ?? []) if (!map.has(s.key)) map.set(s.key, s.label);
    return [...map.entries()];
  }, [niches, nicheId]);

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
        setPreview(result as { total: number; byChannel: Record<CampaignChannel, number>; sample: { id: string; name: string }[] });
      } catch {
        setPreview(null);
      } finally {
        setPreviewLoading(false);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [companyId, nicheId, audienceStatus, audienceSource, audienceQ, minScore]);

  /* ------------------------------------------------------ rascunho local */
  const draft = useWizardDraft({ draftKey: isEdit ? null : "crm-multi:campaign:nova:v1", formRef });

  useEffect(() => {
    if (draft.status !== "restored" || !formRef.current) return;
    const fd = new FormData(formRef.current);
    const get = (k: string) => {
      const v = fd.get(k);
      return typeof v === "string" ? v : "";
    };
    setName(get("name"));
    setCompanyId(get("company_id"));
    setNicheId(get("niche_id"));
    setDescription(get("description"));
    const restoredChannels = fd
      .getAll("channel")
      .filter((v): v is CampaignChannel => typeof v === "string" && (CAMPAIGN_CHANNELS_ORDER as string[]).includes(v));
    if (restoredChannels.length) setChannels(restoredChannels);
    setAudienceStatus(get("audience_status"));
    setAudienceSource(get("audience_source"));
    setAudienceQ(get("audience_q"));
    setMinScore(get("audience_min_score"));
    if (get("scheduled_at")) {
      setScheduledAt(get("scheduled_at"));
      setScheduleChosen(true);
    }
    // Restaurar rascunho de e-mail do sessionStorage (se houver).
    try {
      const raw = sessionStorage.getItem("crm-multi:email-draft");
      if (raw) {
        const parsed = JSON.parse(raw);
        setEmailDoc(parsed.document ?? EMPTY_DOC);
        setEmailSubject(parsed.subject ?? "");
        setEmailPreheader(parsed.preheader ?? "");
        setEmailSettings(parsed.settings ?? emailSettings);
        setEmailEditorSaved(true);
        sessionStorage.removeItem("crm-multi:email-draft");
      }
    } catch {
      // ignora parse erro
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.status]);

  /* ------------------------------------------------------- provedores email */
  const configByChannel = new Map((channelConfig ?? []).map((c) => [c.channel, c]));
  const emailChannelConfigured = configByChannel.get("email")?.configured ?? false;
  const emailProviders = PROVIDERS.filter((p) => p.channel === "email").map((p) => ({
    id: p.id,
    label: p.name,
    configured: emailChannelConfigured,
  }));

  /* ---------------------------------------------------------- passos wizard */
  const steps: WizardStepDef[] = useMemo(
    () => [
      { id: "dados", title: "Dados", description: "Identifique a campanha. Criar salva como rascunho ou agendada — nada é enviado ainda." },
      { id: "canais", title: "Canais", description: "Escolha onde a campanha será entregue. Cada canal ativado ganha sua própria mensagem no passo seguinte." },
      { id: "conteudo", title: "Conteúdo", description: "Escreva a mensagem de cada canal. Para e-mail use o editor visual (arrastar e soltar)." },
      { id: "publico-revisao", title: "Público e revisão", description: "Quem recebe e confirmação final. Nada é enviado até você enviar ou agendar." },
    ],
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
      audience_status: "publico-revisao",
      audience_source: "publico-revisao",
      audience_q: "publico-revisao",
      audience_min_score: "publico-revisao",
      scheduled_at: "publico-revisao",
    };
    for (const ch of CAMPAIGN_CHANNELS_ORDER) {
      map[`tpl_${ch}_body`] = "conteudo";
      map[`tpl_${ch}_subject`] = "conteudo";
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels.join(",")]);

  /* ------------------------------------------------------- validação por passo */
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
          .safeParse({ name, company_id: companyId, niche_id: nicheId || null, description: description || undefined }),
      );
    }
    if (stepId === "canais") {
      return channels.length ? {} : { channel: "Selecione ao menos um canal de envio." };
    }
    if (stepId === "conteudo") {
      const errs: WizardFieldErrors = {};
      for (const ch of channels) {
        if (!templates[ch].body.trim()) {
          errs[`tpl_${ch}_body`] = `Escreva a mensagem de ${CHANNEL_META[ch].label} (não pode ficar vazia).`;
        } else if (templates[ch].body.length > 10000) {
          errs[`tpl_${ch}_body`] = "Mensagem muito longa (máximo de 10.000 caracteres).";
        }
        if (ch === "email" && !templates.email.subject.trim()) {
          errs.tpl_email_subject = "Informe o assunto do e-mail.";
        }
      }
      return errs;
    }
    if (stepId === "publico-revisao") {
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
      if (scheduleChosen && !scheduledAt) {
        return { scheduled_at: "Escolha a data/hora do agendamento — ou volte ao rascunho." };
      }
      return errs;
    }
    return {};
  };

  const handleStepChange = (index: number, stepId: string) => {
    if (!isEdit) draft.recordStep(index);
    if (stepId === "publico-revisao" && formRef.current) {
      const fd = new FormData(formRef.current);
      const get = (k: string) => {
        const v = fd.get(k);
        return typeof v === "string" ? v : "";
      };
      setReviewMeta({ name: get("name"), description: get("description") });
    }
  };

  /* ------------------------------------------------------- painéis das etapas */
  const selectedChannels = CAMPAIGN_CHANNELS_ORDER.filter((ch) => channels.includes(ch));

  const renderMessagePanel = (ch: CampaignChannel) => {
    const meta = CHANNEL_META[ch];
    const Icon = meta.icon;
    const cfg = configByChannel.get(ch);
    const isEmail = ch === "email";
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
        {isEmail ? (
          <>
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
              />
              <FieldError name="tpl_email_subject" />
            </div>
            <div>
              <label className="field-label" htmlFor="tpl_email_preheader">
                Preheader (prévia na caixa de entrada)
              </label>
              <input
                id="tpl_email_preheader"
                name="tpl_email_preheader"
                maxLength={300}
                className="field-input"
                placeholder="Texto curto que aparece ao lado do assunto."
                value={emailPreheader}
                onChange={(e) => setEmailPreheader(e.target.value)}
              />
              <FieldHelp>Opcional. Aparece ao lado do assunto na caixa de entrada do lead.</FieldHelp>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
              <EmailEditor
                campaignId={isEdit ? initial!.id : undefined}
                campaignName={name || "Nova campanha"}
                initialDocument={emailDoc.blocks.length ? emailDoc : EMPTY_DOC}
                initialSubject={emailSubject}
                initialPreheader={emailPreheader}
                initialSettings={emailSettings}
                providers={emailProviders}
                onSaveDraft={({ document, subject, preheader, provider, from_email, from_name, reply_to }) => {
                  setEmailDoc(document);
                  setEmailSubject(subject);
                  setEmailPreheader(preheader ?? "");
                  setEmailSettings({ provider: provider ?? "", from_email: from_email ?? "", from_name: from_name ?? "", reply_to: reply_to ?? "" });
                  setEmailEditorSaved(true);
                  saveEmailDraftToStorage();
                  setTemplateField("email", "subject", subject);
                  setTemplateField("email", "body", preheader ?? "");
                }}
              />
              {emailEditorSaved && (
                <p role="status" className="mt-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
                  Rascunho do e-mail salvo. Ele será aplicado à campanha ao criar.
                </p>
              )}
              <p className="mt-2 text-xs text-zinc-500">
                Dica: crie primeiro a campanha (rascunho) e, em seguida, abra o editor de e-mail
                {isEdit && (
                  <>
                    {" "}
                    <Link href={`/campaigns/${initial!.id}/editor`} className="font-medium text-blue-300 underline">
                      editor de e-mail
                    </Link>{" "}
                    para refinar o layout visual com imagens e botões.
                  </>
                )}
                {!isEdit && " (disponível após salvar a campanha)."}
              </p>
            </div>
          </>
        ) : (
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
            {ch === "sms" && <p className="mt-1 text-xs text-zinc-500">SMS: mensagens longas custam múltiplos créditos no provedor.</p>}
            {ch === "telegram" && (
              <p className="mt-1 text-xs text-zinc-500">
                Telegram: requer <span className="font-mono">metadata.telegram_chat_id</span> no lead.
              </p>
            )}
            {ch === "whatsapp" && (
              <p className="mt-1 text-xs text-zinc-500">
                Use o telefone do lead (com DDI/55). Fora da janela de 24h, a Meta exige template aprovado.
              </p>
            )}
          </div>
        )}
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
            value={name}
            onChange={(e) => setName(e.target.value)}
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
          value={description}
          onChange={(e) => setDescription(e.target.value)}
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

    <div key="publico-revisao" className="space-y-4">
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

      <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.03] mt-4">
        {[
          ["Campanha", reviewMeta.name || name || "—"],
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
        draftIndicator={!isEdit && draft.savedAt ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" role="status">
            <Info className="h-3.5 w-3.5" aria-hidden />
            {draft.status === "restored" ? `Rascunho restaurado (salvo às ${formatDraftTime(draft.savedAt)})` : `Salvo às ${formatDraftTime(draft.savedAt)} neste navegador`}
          </span>
        ) : null}
        onSaveDraft={isEdit ? undefined : () => {
          saveEmailDraftToStorage();
          draft.saveNow();
        }}
        onStepChange={handleStepChange}
        onSubmitConfirmed={() => {
          if (!isEdit) {
            saveEmailDraftToStorage();
            draft.clearDraft();
          }
        }}
      >
        {panels}
      </WizardShell>
      <p className="mt-3 text-xs text-zinc-500">
        Criar não envia nada: o envio acontece na tela da campanha (Enviar agora / Agendar). O editor visual de e-mail fica disponível na campanha criada.
      </p>
    </>
  );
}
