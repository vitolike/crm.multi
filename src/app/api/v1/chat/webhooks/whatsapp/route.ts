import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections } from "@/db/schema";
import { handleApiError } from "@/lib/api-response";
import { normalizeWhatsApp, verifyMetaChallenge, verifyWhatsappSignature } from "@/lib/chat/channels";
import { handleInbound } from "@/lib/chat/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/chat/webhooks/whatsapp (verificação Meta Cloud API). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const challenge = verifyMetaChallenge(url.searchParams, process.env.WHATSAPP_VERIFY_TOKEN?.trim() || "");
  if (challenge) return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  return new Response("forbidden", { status: 403 });
}

function phoneNumberIdOf(payload: unknown): string | null {
  const root = payload as { entry?: Array<{ changes?: Array<{ value?: { metadata?: { phone_number_id?: string } } }> }> };
  const id = root?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id;
  return typeof id === "string" ? id : null;
}

/** POST /api/v1/chat/webhooks/whatsapp */
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    const signature = request.headers.get("x-hub-signature-256");
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
    if (!verifyWhatsappSignature(raw, signature, appSecret || undefined)) {
      return Response.json({ success: false, error: { code: "invalid_signature", message: "Assinatura inválida." } }, { status: 401 });
    }
    const payload = JSON.parse(raw || "{}") as unknown;
    const events = normalizeWhatsApp(payload);
    if (!events.length) return Response.json({ success: true, data: { ignored: true } });

    const phoneId = phoneNumberIdOf(payload);
    let companyId: string | null = null;
    if (phoneId) {
      const [row] = await db
        .select({ companyId: chatChannelConnections.companyId })
        .from(chatChannelConnections)
        .where(and(eq(chatChannelConnections.channel, "whatsapp"), eq(chatChannelConnections.externalId, phoneId)))
        .limit(1);
      companyId = row?.companyId ?? null;
    }
    companyId = companyId ?? process.env.WHATSAPP_DEFAULT_COMPANY_ID?.trim() ?? null;
    if (!companyId) return Response.json({ success: true, data: { ignored: true, reason: "company_not_resolved" } });

    for (const inbound of events) {
      await handleInbound(companyId, inbound).catch((err) => console.error("[chat:whatsapp]", err));
    }
    return Response.json({ success: true, data: { processed: events.length } });
  } catch (err) {
    return handleApiError(err);
  }
}
