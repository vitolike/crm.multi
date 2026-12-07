import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections, type ChatChannel } from "@/db/schema";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { ensureWidgetPublicKey } from "@/lib/chat/auth";
import { chatContext } from "@/lib/chat/http";
import { encryptSecret } from "@/lib/integrations/crypto";
import { channelConnectSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALL_CHANNELS: ChatChannel[] = ["web", "whatsapp", "instagram", "messenger", "telegram", "tiktok"];

function webhookUrl(origin: string, channel: ChatChannel, secret: string | null): string {
  switch (channel) {
    case "whatsapp":
      return `${origin}/api/v1/chat/webhooks/whatsapp`;
    case "instagram":
      return `${origin}/api/v1/chat/webhooks/meta?channel=instagram`;
    case "messenger":
      return `${origin}/api/v1/chat/webhooks/meta?channel=messenger`;
    case "telegram":
      return `${origin}/api/v1/chat/webhooks/telegram${secret ? `?k=${secret}` : ""}`;
    case "tiktok":
      return `${origin}/api/v1/chat/webhooks/tiktok${secret ? `?k=${secret}` : ""}`;
    default:
      return "";
  }
}

/** GET /api/v1/chat/channels — status de todos os canais + URLs de webhook. */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const origin = new URL(request.url).origin;
    const rows = await db
      .select()
      .from(chatChannelConnections)
      .where(eq(chatChannelConnections.companyId, companyId));
    const byChannel = new Map(rows.map((r) => [r.channel, r]));

    const items = [];
    for (const channel of ALL_CHANNELS) {
      const conn = byChannel.get(channel) ?? null;
      const config = (conn?.config ?? {}) as Record<string, unknown>;
      const item: Record<string, unknown> = {
        channel,
        status: conn?.status ?? "disconnected",
        external_id: conn?.externalId ?? null,
        has_token: Boolean(conn?.accessToken),
        webhook_secret: conn?.webhookSecret ?? null,
        webhook_url: webhookUrl(origin, channel, conn?.webhookSecret ?? null),
        connected_at: conn?.connectedAt ?? null,
        config,
      };
      if (channel === "web") {
        const publicKey = typeof config.public_key === "string" && config.public_key ? config.public_key : await ensureWidgetPublicKey(companyId);
        item.status = "connected";
        item.public_key = publicKey;
        item.widget_snippet = `<script src="${origin}/chat-widget.js" data-api-url="${origin}" data-key="${publicKey}"></script>`;
        item.widget_script_url = `${origin}/chat-widget.js`;
      }
      items.push(item);
    }
    return okList(items, { page: 1, limit: items.length, total: items.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/channels — conecta (ou reconecta) um canal. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = channelConnectSchema.parse(body);
    const channel = input.channel as ChatChannel;

    const [existing] = await db
      .select()
      .from(chatChannelConnections)
      .where(and(eq(chatChannelConnections.companyId, companyId), eq(chatChannelConnections.channel, channel)))
      .limit(1);

    const config = { ...((existing?.config as Record<string, unknown>) ?? {}), ...(input.config ?? {}) };
    if (channel === "web" && typeof config.public_key !== "string") {
      config.public_key = "ck_" + randomBytes(18).toString("hex");
    }

    const values = {
      companyId,
      channel,
      status: "connected",
      externalId: input.external_id ?? existing?.externalId ?? null,
      accessToken: input.access_token ? encryptSecret(input.access_token) : existing?.accessToken ?? null,
      webhookSecret: input.webhook_secret ?? existing?.webhookSecret ?? null,
      config,
      connectedAt: new Date(),
      updatedAt: new Date(),
    };

    let saved;
    if (existing) {
      const [row] = await db.update(chatChannelConnections).set(values).where(eq(chatChannelConnections.id, existing.id)).returning();
      saved = row!;
    } else {
      const [row] = await db.insert(chatChannelConnections).values(values).returning();
      saved = row!;
    }
    return ok({
      channel: saved.channel,
      status: saved.status,
      external_id: saved.externalId,
      has_token: Boolean(saved.accessToken),
      webhook_secret: saved.webhookSecret,
      config: saved.config ?? {},
      connected_at: saved.connectedAt,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
