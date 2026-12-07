"use client";

import { useState } from "react";

async function cxFetch<T>(path: string, companyId: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}${path.includes("?") ? "&" : "?"}company_id=${encodeURIComponent(companyId)}`, {
    ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const json = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!res.ok || !json.success) throw new Error(json.error?.message ?? `HTTP ${res.status}`);
  return json.data;
}

interface Rule { id: string; name: string; condition: string; actions: Record<string, unknown>; priority: number; is_active: boolean }
interface Approval { id: string; subject_type: string; subject_id: string; status: string; current_level: number; approvers: string[] }

export function AutomationPanel({ companyId, rules, approvals }: { companyId: string; rules: Rule[]; approvals: Approval[] }) {
  const [name, setName] = useState("");
  const [condition, setCondition] = useState("channel == 'email' AND priority == 'high'");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<string | null>(null);

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    try {
      await cxFetch("/cx/routing-rules", companyId, {
        method: "POST",
        body: JSON.stringify({ name, condition, actions: { strategy: "least_busy" }, priority: 50 }),
      });
      setNotice("Regra criada. Recarregue para vê-la na lista.");
      setName("");
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao criar regra."); }
  }

  async function simulate() {
    try {
      const data = await cxFetch<{ decisions: Array<{ name: string; matched?: boolean; error?: string }> }>(
        "/cx/routing-rules/simulate", companyId,
        { method: "POST", body: JSON.stringify({ channel: "email", priority: "high", customer: { plan: "free" } }) },
      );
      setSimResult(data.decisions.map((d) => `${d.name}: ${d.error ?? (d.matched ? "CASA" : "não casa")}`).join("\n") || "Nenhuma regra ativa.");
    } catch (err) { setSimResult(err instanceof Error ? err.message : "Falha na simulação."); }
  }

  async function decide(id: string, decision: "approved" | "rejected") {
    try {
      await cxFetch(`/cx/approvals/${id}/decide`, companyId, { method: "POST", body: JSON.stringify({ decision }) });
      window.location.reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao decidir."); }
  }

  return (
    <div className="space-y-5">
      {error && <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{notice}</div>}

      <section className="card-panel p-5">
        <h2 className="mb-3 text-base font-bold">Regras de roteamento</h2>
        <div className="space-y-1.5 text-sm">
          {rules.map((r) => (
            <p key={r.id} className="text-zinc-300">
              <span className="font-medium text-zinc-100">{r.priority} · {r.name}</span>{" "}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs text-sky-200">{r.condition}</code>{" "}
              <span className="text-xs text-zinc-500">{r.is_active ? "ativa" : "inativa"}</span>
            </p>
          ))}
          {rules.length === 0 && <p className="text-zinc-400">Nenhuma regra. Crie a primeira abaixo.</p>}
        </div>
        <form onSubmit={createRule} className="mt-4 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input className="field-input" placeholder="Nome da regra" value={name} onChange={(e) => setName(e.target.value)} required aria-label="Nome" />
          <input className="field-input font-mono text-xs" value={condition} onChange={(e) => setCondition(e.target.value)} required aria-label="Condição (DSL)" />
          <button className="btn-primary-native" type="submit">Criar regra</button>
        </form>
        <p className="mt-2 text-[11px] text-zinc-500">DSL segura: <code>channel == &apos;email&apos; AND priority == &apos;high&apos; AND customer.plan == &apos;enterprise&apos;</code> (sem eval; só campos/operadores permitidos).</p>
        <button type="button" onClick={() => void simulate()} className="btn-secondary-native mt-3 text-xs">Simular ticket e-mail/alta</button>
        {simResult && <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-black/30 p-3 text-xs text-zinc-300">{simResult}</pre>}
      </section>

      <section className="card-panel p-5">
        <h2 className="mb-3 text-base font-bold">Aprovações pendentes</h2>
        <div className="space-y-2">
          {approvals.filter((a) => a.status === "pending").map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 p-3">
              <span className="text-sm text-zinc-200">{a.subject_type} · <code className="text-xs">{a.subject_id.slice(0, 8)}…</code> · nível {a.current_level + 1}/{a.approvers.length}</span>
              <span className="flex gap-2">
                <button type="button" onClick={() => void decide(a.id, "approved")} className="btn-primary-native !px-2.5 !py-1 text-xs">Aprovar</button>
                <button type="button" onClick={() => void decide(a.id, "rejected")} className="btn-danger-native !px-2.5 !py-1 text-xs">Rejeitar</button>
              </span>
            </div>
          ))}
          {approvals.filter((a) => a.status === "pending").length === 0 && <p className="text-sm text-zinc-400">Nenhuma aprovação pendente.</p>}
        </div>
      </section>
    </div>
  );
}
