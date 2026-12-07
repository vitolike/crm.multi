import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBroadcasts } from "@/db/schema";
import { broadcastToApi } from "@/lib/chat/serializers";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";
import { sendChatBroadcast } from "@/lib/chat/processor";
import { broadcastCreateSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/broadcasts */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const rows = await db
      .select()
      .from(chatBroadcasts)
      .where(eq(chatBroadcasts.companyId, companyId))
      .orderBy(desc(chatBroadcasts.createdAt))
      .limit(200);
    return okList(rows.map(broadcastToApi), { page: 1, limit: rows.length || 1, total: rows.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/broadcasts {name, message, channels, segment, scheduled_at?, send_now?} */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = broadcastCreateSchema.parse(body);
    const scheduledAt = input.scheduled_at ? new Date(input.scheduled_at) : null;
    const [created] = await db
      .insert(chatBroadcasts)
      .values({
        companyId,
        name: input.name,
        message: input.message as never,
        channels: input.channels,
        segment: input.segment ?? {},
        status: input.send_now ? "sending" : scheduledAt ? "scheduled" : "draft",
        scheduledAt,
      })
      .returning();

    if (input.send_now) {
      const result = await sendChatBroadcast(created!);
      const [fresh] = await db.select().from(chatBroadcasts).where(eq(chatBroadcasts.id, created!.id)).limit(1);
      return ok({ ...broadcastToApi(fresh ?? created!), result }, 201);
    }
    return ok(broadcastToApi(created!), 201);
  } catch (err) {
    return handleApiError(err);
  }
}
