import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxArticles, cxArticleVersions } from "@/db/schema";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import { articleToApi } from "@/lib/cx/service";
import { embed } from "@/lib/cx/domain";
import { articleCreateSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/cx/kb/articles?status=&page=&limit= */
export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "30") || 30));
    const status = url.searchParams.get("status");
    const conditions = [eq(cxArticles.companyId, companyId)];
    if (status) conditions.push(eq(cxArticles.status, status as typeof cxArticles.$inferSelect.status));
    const rows = await db.select().from(cxArticles).where(and(...conditions))
      .orderBy(desc(cxArticles.updatedAt)).limit(limit + 1).offset((page - 1) * limit);
    const hasMore = rows.length > limit;
    return okList(rows.slice(0, limit).map(articleToApi), {
      page, limit, total: rows.slice(0, limit).length, pages: hasMore ? page + 1 : page,
      next_cursor: hasMore ? String(page + 1) : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/cx/kb/articles — nasce draft v1 com versão e embedding. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = articleCreateSchema.parse(body);
    const [article] = await db.insert(cxArticles).values({
      companyId: ctx.companyId, nicheId: input.niche_id ?? undefined,
      title: input.title, body: input.body, categoryId: input.category_id ?? undefined,
      tags: input.tags, language: input.language, visibility: input.visibility,
      status: "draft", version: 1, embedding: embed(`${input.title} ${input.body}`),
      createdBy: actorOf(ctx),
    }).returning();
    await db.insert(cxArticleVersions).values({
      companyId: ctx.companyId, articleId: article.id, version: 1,
      title: article.title, body: article.body, createdBy: actorOf(ctx),
    });
    return ok(articleToApi(article), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
