"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { createApiKeyAction, revokeApiKeyAction } from "@/app/developers/actions";
import type { ApiKeyListItem } from "@/lib/developer-keys";

interface CompanyOption { id: string; name: string }

function fmtDate(d: Date | string | null): string {
  if (!d) return "nunca";
  return new Date(d).toLocaleString("pt-BR");
}

export function DeveloperKeys({
  initialKeys,
  companies,
  canManage,
  forcedCompanyId,
}: {
  initialKeys: ApiKeyListItem[];
  companies: CompanyOption[];
  canManage: boolean;
  /** admin restrito a uma empresa: escopo fixo */
  forcedCompanyId: string | null;
}) {
  const [keys, setKeys] = useState<ApiKeyListItem[]>(initialKeys);
  const [name, setName] = useState("");
  const [companyId, setCompanyId] = useState<string>(forcedCompanyId ?? "");
  const [plainKey, setPlainKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setPlainKey(null);
    try {
      const result = await createApiKeyAction({
        name,
        companyId: forcedCompanyId ?? (companyId || null),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setPlainKey(result.plainKey ?? null);
      setNotice(result.message);
      setName("");
      // a lista pré-preenche a chave nova pelo prefixo devolvido
      if (result.keyPrefix) {
        setKeys((prev) => [
          {
            id: `new-${result.keyPrefix}`,
            name: name || "Chave de API",
            keyPrefix: result.keyPrefix!,
            companyId: forcedCompanyId ?? (companyId || null),
            companyName: forcedCompanyId
              ? (companies.find((c) => c.id === forcedCompanyId)?.name ?? null)
              : companyId
                ? (companies.find((c) => c.id === companyId)?.name ?? null)
                : null,
            isActive: true,
            lastUsedAt: null,
            createdAt: new Date(),
          },
          ...prev,
        ]);
      }
    } catch {
      setError("Erro inesperado ao gerar a chave.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!window.confirm("Revogar esta chave? Sistemas que a usam param de autenticar imediatamente.")) return;
    setBusy(true);
    setError(null);
    try {
      const result = await revokeApiKeyAction({ id });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice(result.message);
      setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, isActive: false } : k)));
    } catch {
      setError("Erro inesperado ao revogar a chave.");
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!plainKey) return;
    try {
      await navigator.clipboard.writeText(plainKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Não foi possível copiar automaticamente — selecione o texto manualmente.");
    }
  }

  return (
    <section className="card-panel p-5 sm:p-6" aria-label="Chaves de API de terceiros">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <KeyRound className="h-4 w-4 text-blue-300" aria-hidden /> Chaves de API — integrações de terceiros
      </h2>
      <p className="mt-2 text-sm text-zinc-300">
        Depois de conectar os provedores em{" "}
        <a className="text-sky-300 underline" href="/integrations">Integrações</a>, gere uma chave para o sistema
        externo (Zapier, Make, seu app…) usar a API REST. A chave é exibida <strong>uma única vez</strong> —
        guardamos só o hash. Chave restrita a uma empresa só acessa os dados dela.
      </p>

      {error && <div className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="mt-3 rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{notice}</div>}

      {plainKey && (
        <div className="mt-3 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4">
          <p className="text-xs font-semibold tracking-wide text-emerald-300 uppercase">Sua chave (copie agora)</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="scroll-thin overflow-x-auto rounded-lg bg-black/40 px-3 py-2 font-mono text-sm break-all text-emerald-100">{plainKey}</code>
            <button type="button" onClick={() => void copyKey()} className="btn-primary-native !px-2.5 !py-1.5 text-xs">
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
          <p className="mt-2 text-xs text-emerald-200/70">Não será possível vê-la novamente. Se perder, revogue e gere outra.</p>
        </div>
      )}

      {canManage ? (
        <form onSubmit={generate} className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <input
            className="field-input"
            placeholder="Nome da chave — ex.: Zapier produção"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
            aria-label="Nome da chave"
          />
          {forcedCompanyId ? (
            <span className="field-input flex items-center text-sm text-zinc-400">
              Escopo: {companies.find((c) => c.id === forcedCompanyId)?.name ?? "sua empresa"}
            </span>
          ) : (
            <select className="field-input" value={companyId} onChange={(e) => setCompanyId(e.target.value)} aria-label="Empresa da chave">
              <option value="">Global (todas as empresas)</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
          <button type="submit" disabled={busy} className="btn-primary-native">
            {busy ? "Gerando…" : "Gerar chave"}
          </button>
        </form>
      ) : (
        <p className="mt-4 text-sm text-zinc-400">Somente administradores geram e revogam chaves de API.</p>
      )}

      <div className="scroll-thin mt-4 overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead>
            <tr className="border-y border-white/[0.07] bg-white/[0.04] text-left text-[11px] tracking-wide text-zinc-400 uppercase">
              <th className="px-3 py-2.5 font-semibold">Nome</th>
              <th className="px-3 py-2.5 font-semibold">Prefixo</th>
              <th className="px-3 py-2.5 font-semibold">Empresa</th>
              <th className="px-3 py-2.5 font-semibold">Último uso</th>
              <th className="px-3 py-2.5 font-semibold">Status</th>
              {canManage && <th className="px-3 py-2.5 font-semibold">Ação</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {keys.map((k) => (
              <tr key={k.id}>
                <td className="px-3 py-2.5 font-medium text-zinc-100">{k.name}</td>
                <td className="px-3 py-2.5 font-mono text-xs text-zinc-400">{k.keyPrefix}…</td>
                <td className="px-3 py-2.5 text-zinc-300">{k.companyName ?? "Global"}</td>
                <td className="px-3 py-2.5 text-zinc-400">{fmtDate(k.lastUsedAt)}</td>
                <td className="px-3 py-2.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${k.isActive ? "bg-emerald-400/15 text-emerald-300" : "bg-zinc-400/15 text-zinc-400"}`}>
                    {k.isActive ? "ativa" : "revogada"}
                  </span>
                </td>
                {canManage && (
                  <td className="px-3 py-2.5">
                    {k.isActive && !k.id.startsWith("new-") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(k.id)}
                        className="btn-danger-native inline-flex items-center gap-1 !px-2.5 !py-1 text-xs"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Revogar
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {keys.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-4 text-zinc-500">Nenhuma chave gerada pelo painel ainda. Chaves do <code className="font-mono">.env</code> (CRM_API_KEYS) continuam valendo.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
