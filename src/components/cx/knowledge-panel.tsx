"use client";

import { useState } from "react";

interface ArticleRow {
  id: string; title: string; status: string; version: number; views: number;
  helpful: number; not_helpful: number; tags: string[];
}
interface Hit { article: ArticleRow & { body: string }; score: number }

async function cxFetch<T>(path: string, companyId: string, init?: RequestInit): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`/api/v1${path}${sep}company_id=${encodeURIComponent(companyId)}`, {
    ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const json = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!res.ok || !json.success) throw new Error(json.error?.message ?? `HTTP ${res.status}`);
  return json.data;
}

export function KnowledgePanel({ companyId, initial }: { companyId: string; initial: ArticleRow[] }) {
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) { setHits(null); return; }
    try {
      setHits(await cxFetch<Hit[]>(`/cx/kb/search?q=${encodeURIComponent(q)}`, companyId));
      setError(null);
    } catch (err) { setError(err instanceof Error ? err.message : "Falha na busca."); }
  }

  async function act(id: string, action: "publish" | "feedback") {
    setBusy(id);
    try {
      if (action === "publish") {
        await cxFetch(`/cx/kb/articles/${id}`, companyId, { method: "PATCH", body: JSON.stringify({ status: "published" }) });
      } else {
        await cxFetch(`/cx/kb/articles/${id}/feedback`, companyId, { method: "POST", body: JSON.stringify({ helpful: true }) });
      }
      setError(null);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha na ação.");
    } finally { setBusy(null); }
  }

  const list = hits ? hits.map((h) => h.article) : initial;
  return (
    <div className="space-y-4">
      {error && <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      <form onSubmit={search} className="flex gap-2">
        <input className="field-input flex-1" placeholder="Buscar na base de conhecimento (híbrida)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar artigos" />
        <button className="btn-primary-native" type="submit">Buscar</button>
        {hits && <button className="btn-secondary-native" type="button" onClick={() => { setHits(null); setQ(""); }}>Limpar</button>}
      </form>
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((a) => (
          <article key={a.id} className="card-panel p-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-semibold text-zinc-100">{a.title}</h3>
              <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[11px] font-medium text-violet-300">{a.status} · v{a.version}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">👁 {a.views} · 👍 {a.helpful} · 👎 {a.not_helpful}{(a.tags ?? []).length ? ` · ${a.tags.join(", ")}` : ""}</p>
            <div className="mt-3 flex gap-2">
              {a.status !== "published" && (
                <button type="button" disabled={busy === a.id} onClick={() => void act(a.id, "publish")} className="btn-primary-native !px-2.5 !py-1 text-xs">Publicar</button>
              )}
              <button type="button" disabled={busy === a.id} onClick={() => void act(a.id, "feedback")} className="btn-secondary-native !px-2.5 !py-1 text-xs">Útil 👍</button>
            </div>
          </article>
        ))}
        {list.length === 0 && <p className="text-sm text-zinc-400">Nenhum artigo encontrado.</p>}
      </div>
    </div>
  );
}
