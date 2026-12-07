import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxArticles, cxTickets } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { articleToApi } from "@/lib/cx/service";
import { cosine, embed } from "@/lib/cx/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/cx/kb/suggest-new — clusters heurísticos: tickets cujo melhor
 * artigo casa com score < 0.08 viram rascunhos sugeridos (sem duplicar título).
 */
export async function POST(request: Request) {
  try {
    const ctx = await cxContext(request);
    assertCanWrite(ctx);
    const tickets = await db.select().from(cxTickets).where(eq(cxTickets.companyId, ctx.companyId));
    const arts = await db.select().from(cxArticles)
      .where(and(eq(cxArticles.companyId, ctx.companyId), eq(cxArticles.status, "published")));
    const existingTitles = new Set(arts.map((a) => a.title));
    const created = [];
    for (const t of tickets) {
      const qv = embed(`${t.subject} ${t.description}`);
      const best = arts.reduce((m, a) => Math.max(m, cosine(qv, (a.embedding ?? embed(a.title)) as number[])), 0);
      const title = `Sugerido: ${t.subject}`;
      if (best < 0.08 && !existingTitles.has(title)) {
        const [row] = await db.insert(cxArticles).values({
          companyId: ctx.companyId, title, body: `Rascunho gerado a partir do ticket ${t.id}: ${t.description}`,
          status: "draft", tags: ["sugerido-ia"], embedding: embed(`${title} ${t.description}`),
        }).returning();
        created.push(articleToApi(row));
        existingTitles.add(title);
      }
    }
    return ok({ created, count: created.length });
  } catch (err) {
    return handleApiError(err);
  }
}
