import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatSequences } from "@/db/schema";
import { sequenceToApi } from "@/lib/chat/serializers";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { sequenceCreateSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/sequences */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const rows = await db
      .select()
      .from(chatSequences)
      .where(eq(chatSequences.companyId, companyId))
      .orderBy(asc(chatSequences.createdAt));
    return okList(rows.map(sequenceToApi), { page: 1, limit: rows.length || 1, total: rows.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/sequences */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = sequenceCreateSchema.parse(body);
    const [created] = await db
      .insert(chatSequences)
      .values({
        companyId,
        name: input.name,
        description: input.description ?? null,
        steps: input.steps as never,
        isActive: input.is_active ?? true,
      })
      .returning();
    return ok(sequenceToApi(created!), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
