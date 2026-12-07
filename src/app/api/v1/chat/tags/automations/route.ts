import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatTagAutomations, type ChatTagAutomationRow } from "@/db/schema";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { tagAutomationSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function automationToApi(a: ChatTagAutomationRow) {
  return {
    id: a.id,
    company_id: a.companyId,
    tag_name: a.tagName,
    action_type: a.actionType,
    action_payload: a.actionPayload ?? {},
    enabled: a.enabled,
    created_at: a.createdAt,
  };
}

/** GET /api/v1/chat/tags/automations */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const rows = await db
      .select()
      .from(chatTagAutomations)
      .where(eq(chatTagAutomations.companyId, companyId))
      .orderBy(asc(chatTagAutomations.createdAt));
    return okList(rows.map(automationToApi), { page: 1, limit: rows.length || 1, total: rows.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/tags/automations */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = tagAutomationSchema.parse(body);
    const [created] = await db
      .insert(chatTagAutomations)
      .values({
        companyId,
        tagName: input.tag_name,
        actionType: input.action_type,
        actionPayload: input.action_payload ?? {},
        enabled: input.enabled ?? true,
      })
      .returning();
    return ok(automationToApi(created!), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
