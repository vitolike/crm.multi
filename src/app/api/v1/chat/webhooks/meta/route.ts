import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections, type ChatChannel } from "@/db/schema";
import { handleApiError, readJson } from "@/lib/api-response";
import { normalizeMeta, verifyMetaChallenge } from "@/lib/chat/channels";
import { handleInbound } from "@/lib/chat/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/webhooks/meta?channel=instagram|messenger (verificação Meta). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const verifyToken =
    url.searchParams.get("verify_token") ||
    process.env.META_VERIFY_TOKEN?.trim() ||
    process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ||
    "";
  const challenge = verifyMetaChallenge(url.searchParams, verifyToken);
  if (challenge) return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  return new Response("forbidden", { status: 403 });
}

async function resolveCompany(channel: ChatChannel, externalId: string | null): Promise<string | null> {
  if (externalId) {
    const [row] = await db
      .select({ companyId: chatChannelConnections.companyId })
      .from(chatChannelConnections)
      .where(and(eq(chatChannelConnections.channel, channel), eq(chatChannelConnections.externalId, externalId)))
      .limit(1);
    if (row) return row.companyId;
  }
  const fallback = process.env.META_DEFAULT_COMPANY_ID?.trim();
  return fallback || null;
}

/** POST /api/v1/chat/webhooks/meta?channel=instagram|messenger */
export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const channelParam = url.searchParams.get("channel");
    const channel: ChatChannel = channelParam === "instagram" ? "instagram" : "messenger";
    const payload = await readJson<unknown>(request);
    const events = normalizeMeta(payload, channel);
    if (!events.length) return Response.json({ success: true, data: { ignored: true } });

    const entryId =
      Array.isArray((payload as { entry?: unknown[] }).entry) &&
      (payload as { entry: Array<Record<string, unknown>> }).entry[0]?.id
        ? String((payload as { entry: Array<Record<string, unknown>> }).entry[0].id)
        : null;
    const companyId = await resolveCompany(channel, entryId);
    if (!companyId) return Response.json({ success: true, data: { ignored: true, reason: "company_not_resolved" } });

    for (const inbound of events) {
      await handleInbound(companyId, inbound).catch((err) => console.error("[chat:meta]", err));
    }
    return Response.json({ success: true, data: { processed: events.length } });
  } catch (err) {
    return handleApiError(err);
  }
}
