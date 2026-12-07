import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections } from "@/db/schema";
import { handleApiError, readJson } from "@/lib/api-response";
import { normalizeTelegram, verifyTelegramSecret } from "@/lib/chat/channels";
import { handleInbound } from "@/lib/chat/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/chat/webhooks/telegram?k=<webhook_secret>
 * Configure o webhook do bot apontando para esta URL (com o segredo da conexão).
 */
export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const key = url.searchParams.get("k") || "";
    const secretOk = verifyTelegramSecret(request.headers.get("x-telegram-bot-api-secret-token"), process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined);
    if (!secretOk) {
      return Response.json({ success: false, error: { code: "invalid_secret", message: "Segredo inválido." } }, { status: 401 });
    }

    let companyId: string | null = null;
    if (key) {
      const [row] = await db
        .select({ companyId: chatChannelConnections.companyId })
        .from(chatChannelConnections)
        .where(and(eq(chatChannelConnections.channel, "telegram"), eq(chatChannelConnections.webhookSecret, key)))
        .limit(1);
      companyId = row?.companyId ?? null;
    }
    companyId = companyId ?? process.env.TELEGRAM_DEFAULT_COMPANY_ID?.trim() ?? null;
    if (!companyId) return Response.json({ success: true, data: { ignored: true, reason: "company_not_resolved" } });

    const payload = await readJson<unknown>(request);
    const events = normalizeTelegram(payload);
    for (const inbound of events) {
      await handleInbound(companyId, inbound).catch((err) => console.error("[chat:telegram]", err));
    }
    return Response.json({ success: true, data: { processed: events.length } });
  } catch (err) {
    return handleApiError(err);
  }
}
