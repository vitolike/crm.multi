import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxArticles, cxArticleFeedback } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { articleToApi, emitEvent } from "@/lib/cx/service";
import { notFound } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const feedbackSchema = z.object({ helpful: z.boolean(), comment: z.string().max(2000).default("") });

/** POST /api/v1/cx/kb/articles/:id/feedback — ≥3 "não útil" dispara article.review_needed. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const { id } = await params;
    const input = feedbackSchema.parse(body);
    const [article] = await db.select().from(cxArticles)
      .where(and(eq(cxArticles.id, id), eq(cxArticles.companyId, ctx.companyId))).limit(1);
    if (!article) throw notFound("Artigo");
    await db.insert(cxArticleFeedback).values({
      companyId: ctx.companyId, articleId: id, helpful: input.helpful,
      comment: input.comment, createdBy: actorOf(ctx),
    });
    const [updated] = await db.update(cxArticles).set({
      helpful: article.helpful + (input.helpful ? 1 : 0),
      notHelpful: article.notHelpful + (input.helpful ? 0 : 1),
      updatedAt: new Date(),
    }).where(eq(cxArticles.id, id)).returning();
    const reviewTask = updated.notHelpful >= 3;
    if (reviewTask) {
      await emitEvent(ctx.companyId, actorOf(ctx), "article.review_needed", { article_id: id, not_helpful: updated.notHelpful }, "article", id);
    }
    return ok({ article: articleToApi(updated), review_task: reviewTask ? "created" : null });
  } catch (err) {
    return handleApiError(err);
  }
}
