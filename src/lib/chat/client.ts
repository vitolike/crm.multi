/** Cliente HTTP do painel de chat (usa cookie de sessão + company_id do escopo). */

export class ChatApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
  pagination?: unknown;
}

function withCompany(path: string, companyId: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}company_id=${encodeURIComponent(companyId)}`;
}

export async function chatFetch<T = unknown>(
  path: string,
  companyId: string,
  init: RequestInit = {},
): Promise<T> {
  const url = withCompany(path, companyId);
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
      ...init,
    });
  } catch {
    throw new ChatApiError("Falha de rede ao falar com o servidor.", 0);
  }
  const json = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !json?.success) {
    const message = json?.error?.message || `Erro ${res.status}.`;
    throw new ChatApiError(message, res.status, json?.error?.code);
  }
  return json.data as T;
}

export const chatGet = <T = unknown>(path: string, companyId: string) =>
  chatFetch<T>(path, companyId, { method: "GET" });

export const chatPost = <T = unknown>(path: string, companyId: string, body: unknown) =>
  chatFetch<T>(path, companyId, { method: "POST", body: JSON.stringify(body ?? {}) });

export const chatPatch = <T = unknown>(path: string, companyId: string, body: unknown) =>
  chatFetch<T>(path, companyId, { method: "PATCH", body: JSON.stringify(body ?? {}) });

export const chatDelete = <T = unknown>(path: string, companyId: string) =>
  chatFetch<T>(path, companyId, { method: "DELETE" });

/** Tipos espelhando as respostas da API de chat (subset usado pela UI). */
export interface ApiFlow {
  id: string;
  name: string;
  description: string | null;
  definition: { start_node: string; nodes: Record<string, Record<string, unknown>>; edges?: unknown[] };
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  is_active: boolean;
  niche_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiConversation {
  id: string;
  lead_id: string | null;
  flow_id: string | null;
  channel: string;
  channel_user_id: string;
  mode: string;
  status: string;
  priority: string;
  assigned_to: string | null;
  bot_paused: boolean;
  handoff: boolean;
  last_message_at: string | null;
  last_message?: string | null;
  created_at: string;
  contact: ApiContact | null;
}

export interface ApiContact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  intent?: string | null;
  gender?: string | null;
  timezone?: string | null;
  language?: string | null;
  status: string;
  source: string;
  score: number;
  tags: string[];
  custom_fields: Record<string, unknown>;
  channel: string | null;
  channel_user_id: string | null;
  first_interaction_at: string | null;
  last_interaction_at: string | null;
  is_active?: boolean;
  created_at: string;
}

export interface ApiMessage {
  id: string;
  role: string;
  content: string;
  channel: string | null;
  meta?: Record<string, unknown>;
  created_at: string;
}

export const CHANNEL_LABELS: Record<string, string> = {
  web: "Widget Web",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  telegram: "Telegram",
  tiktok: "TikTok",
};
