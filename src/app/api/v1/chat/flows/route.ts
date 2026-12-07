import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatFlows } from "@/db/schema";
import { flowToApi } from "@/lib/chat/serializers";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { flowCreateSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/flows?company_id=&active=true */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const url = new URL(request.url);
    const activeOnly = url.searchParams.get("active");
    const rows = await db
      .select()
      .from(chatFlows)
      .where(eq(chatFlows.companyId, companyId))
      .orderBy(desc(chatFlows.updatedAt));
    const items = activeOnly === "false" ? rows : rows.filter((r) => activeOnly === "true" ? r.isActive : true);
    return okList(items.map(flowToApi), { page: 1, limit: items.length || 1, total: items.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/flows */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { auth, companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = flowCreateSchema.parse(body);
    const [created] = await db
      .insert(chatFlows)
      .values({
        companyId,
        nicheId: input.niche_id ?? null,
        name: input.name,
        description: input.description ?? null,
        definition: (input.definition ?? { start_node: "start", nodes: {} }) as never,
        triggerType: input.trigger_type ?? "manual",
        triggerConfig: input.trigger_config ?? {},
        isActive: input.is_active ?? true,
        createdBy: auth.userId ?? auth.keyName,
      })
      .returning();
    return ok(flowToApi(created!), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
