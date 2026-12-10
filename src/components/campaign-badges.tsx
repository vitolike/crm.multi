import { Mail, MessageCircle, Phone, Send, Smartphone } from "lucide-react";
import type { CampaignChannel, CampaignStatus, DeliveryStatus } from "@/db/schema";

export const CHANNEL_META: Record<
  CampaignChannel,
  { label: string; icon: typeof Mail; chipClass: string; example: string }
> = {
  whatsapp: {
    label: "WhatsApp",
    icon: MessageCircle,
    chipClass: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
    example: "Olá {{primeiro_nome}}! 👋 Seu bônus de boas-vindas já está disponível. Jogue agora e boa sorte!",
  },
  email: {
    label: "E-mail",
    icon: Mail,
    chipClass: "border-sky-400/30 bg-sky-400/10 text-sky-200",
    example: "Olá {{primeiro_nome}}, tudo bem?\n\nPreparamos uma oferta exclusiva para você. Acesse sua conta e confira.",
  },
  sms: {
    label: "SMS",
    icon: Smartphone,
    chipClass: "border-violet-400/30 bg-violet-400/10 text-violet-200",
    example: "{{empresa}}: {{primeiro_nome}}, seu codigo chegou! Use e aproveite. Responda SAIR para nao receber.",
  },
  telegram: {
    label: "Telegram",
    icon: Send,
    chipClass: "border-cyan-400/30 bg-cyan-400/10 text-cyan-200",
    example: "Olá {{primeiro_nome}}! 📣 Novidade: sua oferta já está disponível. Toque para conferir.",
  },
  voice: {
    label: "Voz",
    icon: Phone,
    chipClass: "border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200",
    example: "Roteiro do áudio — Olá {{primeiro_nome}}, aqui é da {{empresa}}! Sua oferta já está disponível. (o corpo não é falado: quem toca é o áudio cadastrado na Pushfy)",
  },
};

export const CAMPAIGN_CHANNELS_ORDER: CampaignChannel[] = ["whatsapp", "email", "sms", "telegram", "voice"];

export function ChannelChip({ channel }: { channel: CampaignChannel }) {
  const meta = CHANNEL_META[channel];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.chipClass}`}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {meta.label}
    </span>
  );
}

const CAMPAIGN_STATUS_META: Record<CampaignStatus, { label: string; className: string }> = {
  draft: { label: "Rascunho", className: "bg-zinc-400/15 text-zinc-300" },
  scheduled: { label: "Agendada", className: "bg-sky-400/15 text-sky-200" },
  sending: { label: "Enviando", className: "bg-amber-400/15 text-amber-200" },
  paused: { label: "Pausada", className: "bg-orange-400/15 text-orange-200" },
  completed: { label: "Concluída", className: "bg-emerald-400/15 text-emerald-200" },
  failed: { label: "Falhou", className: "bg-red-400/15 text-red-200" },
  cancelled: { label: "Cancelada", className: "bg-zinc-400/15 text-zinc-400 line-through" },
};

export function CampaignStatusChip({ status }: { status: CampaignStatus }) {
  const meta = CAMPAIGN_STATUS_META[status];
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${meta.className}`}>
      {meta.label}
    </span>
  );
}

const DELIVERY_STATUS_META: Record<DeliveryStatus, { label: string; className: string }> = {
  pending: { label: "Pendente", className: "bg-amber-400/15 text-amber-200" },
  sent: { label: "Enviada", className: "bg-emerald-400/15 text-emerald-200" },
  simulated: { label: "Simulada", className: "bg-violet-400/15 text-violet-200" },
  failed: { label: "Falhou", className: "bg-red-400/15 text-red-200" },
  skipped: { label: "Ignorada", className: "bg-zinc-400/15 text-zinc-400" },
};

export function DeliveryStatusChip({ status }: { status: DeliveryStatus }) {
  const meta = DELIVERY_STATUS_META[status];
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${meta.className}`}>
      {meta.label}
    </span>
  );
}
