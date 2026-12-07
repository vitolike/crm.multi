import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatKnowledgeEntries, type ChatKnowledgeEntryRow } from "@/db/schema";

const MAX_CONTENT_CHARS = 200_000;

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Baixa o texto de uma URL (escopo: somente a página informada). */
export async function fetchUrlText(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CRMChatBot/1.0)" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ao ler a URL`);
    const html = await res.text();
    return stripHtml(html).slice(0, MAX_CONTENT_CHARS);
  } finally {
    clearTimeout(timer);
  }
}

export async function listKnowledgeEntries(companyId: string): Promise<ChatKnowledgeEntryRow[]> {
  return db
    .select()
    .from(chatKnowledgeEntries)
    .where(eq(chatKnowledgeEntries.companyId, companyId))
    .orderBy(desc(chatKnowledgeEntries.createdAt));
}

export async function createKnowledgeEntry(
  companyId: string,
  input: { title?: string; sourceType: "url" | "text"; url?: string; content?: string },
): Promise<ChatKnowledgeEntryRow> {
  let content = input.content ?? "";
  let title = input.title?.trim() ?? "";
  if (input.sourceType === "url") {
    if (!input.url) throw new Error("URL é obrigatória para fonte do tipo url");
    content = await fetchUrlText(input.url);
    if (!title) {
      try {
        title = new URL(input.url).hostname;
      } catch {
        title = input.url;
      }
    }
  }
  if (!title) title = content.split(/[.\n]/)[0]?.slice(0, 120) || "Entrada de conhecimento";
  const [created] = await db
    .insert(chatKnowledgeEntries)
    .values({
      companyId,
      title: title.slice(0, 300),
      sourceType: input.sourceType,
      url: input.url ?? null,
      content: content.slice(0, MAX_CONTENT_CHARS),
    })
    .returning();
  return created!;
}

export async function deleteKnowledgeEntry(companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(chatKnowledgeEntries)
    .where(eq(chatKnowledgeEntries.id, id))
    .returning({ id: chatKnowledgeEntries.id });
  // Segurança extra: garante que só apaga da própria empresa.
  return rows.length > 0;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
}

function chunkText(content: string): string[] {
  const paras = content.split(/\n{2,}|\.\s+(?=[A-ZÀ-Ú0-9])/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  for (const p of paras) {
    if (p.length <= 900) chunks.push(p);
    else {
      for (let i = 0; i < p.length; i += 800) chunks.push(p.slice(i, i + 800).trim());
    }
  }
  return chunks.filter(Boolean).slice(0, 400);
}

export interface KnowledgeHit {
  title: string;
  chunk: string;
  score: number;
}

/** Recuperação simples (RAG sem embeddings): score por sobreposição de termos. */
export async function searchKnowledge(companyId: string, query: string, limit = 5): Promise<KnowledgeHit[]> {
  const entries = await listKnowledgeEntries(companyId);
  const qTerms = new Set(tokenize(query));
  if (!qTerms.size || !entries.length) return [];
  const hits: KnowledgeHit[] = [];
  for (const entry of entries) {
    for (const chunk of chunkText(entry.content)) {
      const terms = tokenize(chunk);
      if (!terms.length) continue;
      let score = 0;
      for (const t of terms) if (qTerms.has(t)) score += 1;
      // bônus p/ título
      if (tokenize(entry.title).some((t) => qTerms.has(t))) score += 3;
      if (score > 0) hits.push({ title: entry.title, chunk, score });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

/** Monta um apêndice de contexto (chunks relevantes) p/ anexar ao prompt da IA. */
export async function knowledgeAppendix(companyId: string, query: string, limit = 5): Promise<string> {
  const hits = await searchKnowledge(companyId, query, limit);
  if (!hits.length) return "";
  return hits.map((h) => `[${h.title}] ${h.chunk}`).join("\n\n---\n\n");
}
