import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatGrowthTriggers } from "@/db/schema";
import { triggerToApi } from "@/lib/chat/serializers";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { triggerCreateSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/triggers */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const rows = await db
      .select()
      .from(chatGrowthTriggers)
      .where(eq(chatGrowthTriggers.companyId, companyId))
      .orderBy(asc(chatGrowthTriggers.createdAt));
    return okList(rows.map(triggerToApi), { page: 1, limit: rows.length || 1, total: rows.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/triggers */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = triggerCreateSchema.parse(body);
    const [created] = await db
      .insert(chatGrowthTriggers)
      .values({
        companyId,
        type: input.type,
        name: input.name ?? "",
        channel: input.channel ?? "web",
        enabled: input.enabled ?? true,
        flowId: input.flow_id ?? null,
        config: input.config ?? {},
      })
      .returning();
    return ok(triggerToApi(created!), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
