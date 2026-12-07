"use client";

import { useState } from "react";
import { Tag, X } from "lucide-react";
import { chatPost } from "@/lib/chat/client";

/** Editor de tags do contato (salva via API). */
export function TagsEditor({
  companyId,
  contactId,
  initialTags,
  onChanged,
}: {
  companyId: string;
  contactId: string;
  initialTags: string[];
  onChanged?: (tags: string[]) => void;
}) {
  const [tags, setTags] = useState<string[]>(initialTags);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function persist(nextAdd: string[], nextRemove: string[]) {
    setBusy(true);
    setError(null);
    try {
      const updated = await chatPost<{ tags: string[] }>(`/api/v1/chat/contacts/${contactId}/tags`, companyId, {
        add: nextAdd,
        remove: nextRemove,
      });
      setTags(updated.tags);
      onChanged?.(updated.tags);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar tags.");
    } finally {
      setBusy(false);
    }
  }

  function addFromDraft() {
    const value = draft.trim();
    if (!value) return;
    setDraft("");
    void persist([value], []);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag className="h-3.5 w-3.5 text-zinc-500" aria-hidden />
        {tags.length === 0 && <span className="text-xs text-zinc-500">Sem tags</span>}
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full border border-[#0a84ff]/30 bg-[#0a84ff]/10 py-0.5 pr-1 pl-2.5 text-[11px] font-medium text-sky-200"
          >
            {tag}
            <button
              type="button"
              aria-label={`Remover tag ${tag}`}
              disabled={busy}
              onClick={() => void persist([], [tag])}
              className="grid h-4 w-4 place-items-center rounded-full text-sky-300 transition hover:bg-white/10 disabled:opacity-50"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addFromDraft();
            }
          }}
          placeholder="Nova tag e Enter…"
          className="field-input field-input-sm"
          disabled={busy}
        />
        <button type="button" className="btn-ghost-native min-h-9 px-3 text-xs" disabled={busy || !draft.trim()} onClick={addFromDraft}>
          Adicionar
        </button>
      </div>
      {error && <p className="field-error mt-1">{error}</p>}
    </div>
  );
}
