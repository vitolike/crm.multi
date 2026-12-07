import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxArticles, cxArticleVersions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { articleToApi, emitEvent } from "@/lib/cx/service";
import { embed } from "@/lib/cx/domain";
import { articlePatchSchema } from "@/lib/cx/validators";
import { notFound } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function getArticle(companyId: string, id: string) {
  const [a] = await db.select().from(cxArticles)
    .where(and(eq(cxArticles.id, id), eq(cxArticles.companyId, companyId))).limit(1);
  if (!a || a.deletedAt) throw notFound("Artigo");
  return a;
}

/** GET /api/v1/cx/kb/articles/:id (incrementa views) */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await cxContext(request);
    const { id } = await params;
    const article = await getArticle(companyId, id);
    const [updated] = await db.update(cxArticles).set({ views: article.views + 1 }).where(eq(cxArticles.id, id)).returning();
    return ok(articleToApi(updated));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/cx/kb/articles/:id — edição gera nova versão; publish emite evento. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = articlePatchSchema.parse(body);
    const article = await getArticle(ctx.companyId, id);
    const patch: Partial<typeof cxArticles.$inferInsert> = { updatedAt: new Date() };
    if (input.title !== undefined) patch.title = input.title;
    if (input.body !== undefined) patch.body = input.body;
    if (input.status !== undefined) patch.status = input.status;
    if (input.tags !== undefined) patch.tags = input.tags;
    if (input.visibility !== undefined) patch.visibility = input.visibility;
    if (input.language !== undefined) patch.language = input.language;
    if (input.category_id !== undefined) patch.categoryId = input.category_id;
    const contentChanged = input.title !== undefined || input.body !== undefined;
    const newVersion = contentChanged ? article.version + 1 : article.version;
    if (contentChanged) {
      patch.version = newVersion;
      patch.embedding = embed(`${input.title ?? article.title} ${input.body ?? article.body}`);
    }
    if (input.status === "published") patch.publishAt = new Date();
    const [updated] = await db.update(cxArticles).set(patch).where(eq(cxArticles.id, id)).returning();
    if (contentChanged) {
      await db.insert(cxArticleVersions).values({
        companyId: ctx.companyId, articleId: id, version: newVersion,
        title: updated.title, body: updated.body, createdBy: actorOf(ctx),
      });
    }
    if (input.status === "published") {
      await emitEvent(ctx.companyId, actorOf(ctx), "article.published", { article_id: id }, "article", id);
    }
    return ok(articleToApi(updated));
  } catch (err) {
    return handleApiError(err);
  }
}
