import type { ChatChannel, FlowButton } from "@/db/schema";

/** Mensagem de saída estruturada (bot/agente → usuário). */
export interface OutboundMessage {
  text: string;
  image_url?: string;
  buttons?: FlowButton[];
  quick_replies?: string[];
  /** Tag aprovada p/ janela de 24h (Meta): ex. CONFIRMED_EVENT_UPDATE. */
  message_tag?: string;
}

/** Evento de entrada normalizado (qualquer canal → formato interno). */
export interface NormalizedInbound {
  channel: ChatChannel;
  channelUserId: string;
  senderName?: string;
  /** message (DM) | comment | story_reply | postback | ref */
  eventType: "message" | "comment" | "story_reply" | "postback" | "ref";
  text?: string;
  postback?: string;
  ref?: string;
  /** id externo da mensagem (p/ idempotência/debug) */
  externalMessageId?: string;
  /** campos crus do provedor (auditoria) */
  raw?: unknown;
  language?: string;
  timezone?: string;
}

/** Resultado padronizado de um envio por canal. */
export interface ChannelSendOutcome {
  ok: boolean;
  simulated?: boolean;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
  /** envio barrado pela janela de 24h da Meta/WhatsApp */
  outsideWindow?: boolean;
}

export interface InboundResult {
  conversationId: string;
  contactId: string | null;
  /** mensagens do bot p/ devolver ao chamador (canal web/widget) */
  messages: OutboundMessage[];
  leadCaptured: boolean;
}
