import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxFaqEntries } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { faqSchema } from "@/lib/cx/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const rows = await db.select().from(cxFaqEntries).where(eq(cxFaqEntries.companyId, companyId));
    return ok(rows.map((f) => ({ id: f.id, question: f.question, answer: f.answer, article_id: f.articleId, variations: f.variations })));
  } catch (err) { return handleApiError(err); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const input = faqSchema.parse(body);
    const [row] = await db.insert(cxFaqEntries).values({
      companyId: ctx.companyId, question: input.question, answer: input.answer,
      articleId: input.article_id ?? undefined, variations: input.variations,
    }).returning();
    return ok({ id: row.id, question: row.question, answer: row.answer }, 201);
  } catch (err) { return handleApiError(err); }
}
