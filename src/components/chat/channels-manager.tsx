"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Power, RadioTower } from "lucide-react";
import { chatDelete, chatGet, chatPost, CHANNEL_LABELS } from "@/lib/chat/client";
import { ErrorBanner, Loading, StatusPill } from "./ui-bits";

interface ChannelRow {
  channel: string;
  status: string;
  external_id: string | null;
  has_token: boolean;
  webhook_secret: string | null;
  webhook_url: string;
  connected_at: string | null;
  config: Record<string, unknown>;
  public_key?: string;
  widget_snippet?: string;
  widget_script_url?: string;
}

const CHANNEL_HINTS: Record<string, string> = {
  web: "Widget embeddável no seu site. Cole o snippet no HTML antes de </body>.",
  whatsapp: "Meta Cloud API: informe o Phone Number ID (external_id) e um token permanente. Webhook de entrada abaixo.",
  instagram: "Instagram Messaging (Graph API): informe o ID da conta IG e o token da página. Webhook Meta abaixo.",
  messenger: "Facebook Messenger: informe o ID da Página e o token da página. Webhook Meta abaixo.",
  telegram: "Bot do Telegram: cole o token do @BotFather e configure o webhook com o segredo gerado.",
  tiktok: "TikTok: receba eventos via webhook (envio de DMs depende da API parceira do TikTok).",
};

export function ChannelsManager({ companyId }: { companyId: string }) {
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, { externalId: string; token: string; secret: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await chatGet<ChannelRow[]>("/api/v1/chat/channels", companyId);
      setChannels(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar canais.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  function copyText(key: string, value: string) {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  }

  async function connect(ch: ChannelRow) {
    const f = forms[ch.channel] ?? { externalId: "", token: "", secret: "" };
    setBusy(ch.channel);
    setError(null);
    try {
      await chatPost("/api/v1/chat/channels", companyId, {
        channel: ch.channel,
        external_id: f.externalId.trim() || undefined,
        access_token: f.token.trim() || undefined,
        webhook_secret: f.secret.trim() || ch.webhook_secret || undefined,
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao conectar canal.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(ch: ChannelRow) {
    setBusy(ch.channel);
    try {
      await chatDelete(`/api/v1/chat/channels/${ch.channel}`, companyId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao desconectar.");
    } finally {
      setBusy(null);
    }
  }

  function testWidget(ch: ChannelRow) {
    if (!ch.widget_script_url || !ch.public_key) return;
    const s = document.createElement("script");
    s.src = ch.widget_script_url;
    s.setAttribute("data-api-url", window.location.origin);
    s.setAttribute("data-key", ch.public_key);
    s.setAttribute("data-title", "Atendimento (teste)");
    document.body.appendChild(s);
  }

  if (loading) return <Loading label="Carregando canais…" />;

  return (
    <div>
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <RadioTower className="h-5 w-5 text-sky-300" aria-hidden /> Canais
        </h1>
        <p className="text-sm text-zinc-400">Conecte onde seus clientes conversam. Você pode trocar de canal quando quiser, sem ficar preso ao primeiro.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      <div className="grid gap-4 xl:grid-cols-2">
        {channels.map((ch) => {
          const connected = ch.status === "connected";
          const form = forms[ch.channel] ?? { externalId: "", token: "", secret: "" };
          const setForm = (patch: Partial<typeof form>) =>
            setForms((prev) => ({ ...prev, [ch.channel]: { ...(prev[ch.channel] ?? { externalId: "", token: "", secret: "" }), ...patch } }));
          return (
            <article key={ch.channel} className="card-panel p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-white">{CHANNEL_LABELS[ch.channel] ?? ch.channel}</h2>
                  <p className="mt-0.5 text-[13px] text-zinc-400">{CHANNEL_HINTS[ch.channel]}</p>
                </div>
                <StatusPill status={ch.status} />
              </div>

              {ch.channel !== "web" && (
                <div className="mt-3">
                  <p className="field-label">URL do webhook (configure no provedor)</p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-[8px] border border-white/[0.07] bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">{ch.webhook_url}</code>
                    <button type="button" onClick={() => copyText(`wh-${ch.channel}`, ch.webhook_url)} className="btn-ghost-native min-h-8 px-2.5 text-[11px]">
                      {copied === `wh-${ch.channel}` ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                      {copied === `wh-${ch.channel}` ? "Copiado" : "Copiar"}
                    </button>
                  </div>
                </div>
              )}

              {ch.channel === "web" && ch.widget_snippet && (
                <div className="mt-3">
                  <p className="field-label">Snippet para colar no seu site</p>
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-[8px] border border-white/[0.07] bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">{ch.widget_snippet}</code>
                    <button type="button" onClick={() => copyText("snippet", ch.widget_snippet!)} className="btn-ghost-native min-h-8 px-2.5 text-[11px]">
                      {copied === "snippet" ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                      {copied === "snippet" ? "Copiado" : "Copiar"}
                    </button>
                  </div>
                  <button type="button" onClick={() => testWidget(ch)} className="mt-2 text-xs text-sky-300 hover:text-sky-200">
                    Testar o widget nesta página →
                  </button>
                </div>
              )}

              <div className="mt-4 grid gap-2">
                {ch.channel !== "web" && (
                  <>
                    <div>
                      <label className="field-label" htmlFor={`ext-${ch.channel}`}>ID externo (página / número / conta)</label>
                      <input id={`ext-${ch.channel}`} value={form.externalId} onChange={(e) => setForm({ externalId: e.target.value })} className="field-input field-input-sm font-mono text-xs" placeholder={ch.external_id ?? ""} />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`tok-${ch.channel}`}>Token de acesso {ch.has_token ? "(já salvo)" : ""}</label>
                      <input id={`tok-${ch.channel}`} type="password" value={form.token} onChange={(e) => setForm({ token: e.target.value })} className="field-input field-input-sm font-mono text-xs" placeholder="••••••••" autoComplete="off" />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`sec-${ch.channel}`}>Segredo do webhook</label>
                      <input id={`sec-${ch.channel}`} value={form.secret} onChange={(e) => setForm({ secret: e.target.value })} className="field-input field-input-sm font-mono text-xs" placeholder={ch.webhook_secret ?? "defina um segredo"} />
                      <p className="field-help">Telegram/TikTok usam este segredo na URL (?k=...). Meta usa o verify token do app.</p>
                    </div>
                  </>
                )}
                <div className="flex gap-2 pt-1">
                  <button type="button" disabled={busy === ch.channel} onClick={() => void connect(ch)} className="btn-primary-native min-h-9 px-4 text-xs disabled:opacity-50">
                    <Power className="h-3.5 w-3.5" aria-hidden /> {busy === ch.channel ? "Conectando…" : connected ? "Reconectar / atualizar" : "Conectar"}
                  </button>
                  {connected && ch.channel !== "web" && (
                    <button type="button" disabled={busy === ch.channel} onClick={() => void disconnect(ch)} className="btn-ghost-native min-h-9 px-3 text-xs disabled:opacity-50">
                      Desconectar
                    </button>
                  )}
                </div>
                {ch.external_id && <p className="text-[11px] text-zinc-500">ID atual: <span className="font-mono">{ch.external_id}</span></p>}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
