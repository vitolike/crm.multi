import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { companies } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z.object({
  ai_chat_enabled: z.boolean().optional(),
  greeting: z.string().trim().max(1000).optional(),
  chat_webhook_url: z.string().trim().max(2000).optional(),
});

function toApi(settings: Record<string, unknown>) {
  const ai = (settings.ai_chat as Record<string, unknown> | undefined) ?? {};
  return {
    ai_chat_enabled: ai.enabled === true,
    greeting: typeof settings.greeting === "string" ? settings.greeting : "",
    chat_webhook_url: typeof settings.chat_webhook_url === "string" ? settings.chat_webhook_url : "",
  };
}

async function loadSettings(companyId: string): Promise<Record<string, unknown>> {
  const [row] = await db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId)).limit(1);
  return (row?.settings ?? {}) as Record<string, unknown>;
}

/** GET /api/v1/chat/settings */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    return ok(toApi(await loadSettings(companyId)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/chat/settings — mescla em companies.settings. */
export async function PATCH(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = patchSchema.parse(body);
    const current = await loadSettings(companyId);
    const next: Record<string, unknown> = { ...current };
    if (input.ai_chat_enabled !== undefined) {
      next.ai_chat = { ...((current.ai_chat as Record<string, unknown>) ?? {}), enabled: input.ai_chat_enabled };
    }
    if (input.greeting !== undefined) next.greeting = input.greeting;
    if (input.chat_webhook_url !== undefined) next.chat_webhook_url = input.chat_webhook_url;
    await db.update(companies).set({ settings: next, updatedAt: new Date() }).where(eq(companies.id, companyId));
    return ok(toApi(next));
  } catch (err) {
    return handleApiError(err);
  }
}
