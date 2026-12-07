import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections } from "@/db/schema";
import { handleApiError, readJson } from "@/lib/api-response";
import { normalizeTikTok } from "@/lib/chat/channels";
import { handleInbound } from "@/lib/chat/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/chat/webhooks/tiktok?k=<webhook_secret> (JSON normalizado flexível). */
export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const key = url.searchParams.get("k") || "";
    let companyId: string | null = null;
    if (key) {
      const [row] = await db
        .select({ companyId: chatChannelConnections.companyId })
        .from(chatChannelConnections)
        .where(and(eq(chatChannelConnections.channel, "tiktok"), eq(chatChannelConnections.webhookSecret, key)))
        .limit(1);
      companyId = row?.companyId ?? null;
    }
    companyId = companyId ?? process.env.TIKTOK_DEFAULT_COMPANY_ID?.trim() ?? null;
    if (!companyId) return Response.json({ success: true, data: { ignored: true, reason: "company_not_resolved" } });

    const payload = await readJson<unknown>(request);
    const items = Array.isArray(payload) ? payload : [payload];
    let processed = 0;
    for (const item of items) {
      for (const inbound of normalizeTikTok(item)) {
        await handleInbound(companyId, inbound).catch((err) => console.error("[chat:tiktok]", err));
        processed++;
      }
    }
    return Response.json({ success: true, data: { processed } });
  } catch (err) {
    return handleApiError(err);
  }
}
