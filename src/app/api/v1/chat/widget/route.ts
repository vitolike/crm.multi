import { handleApiError, ok, readJson } from "@/lib/api-response";
import { resolveWidgetCompany } from "@/lib/chat/auth";
import { handleInbound } from "@/lib/chat/processor";
import { widgetMessageSchema } from "@/lib/chat/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Chat-Key, Authorization",
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * POST /api/v1/chat/widget — usado pelo widget embeddável.
 * Identifica a empresa pela chave pública (X-Chat-Key) do canal web.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const key =
      request.headers.get("x-chat-key") ||
      (typeof body.api_key === "string" ? body.api_key : "") ||
      (typeof body.company_key === "string" ? body.company_key : "");
    const resolved = await resolveWidgetCompany(key);
    if (!resolved) {
      return Response.json(
        { success: false, error: { code: "invalid_widget_key", message: "Chave do widget inválida." } },
        { status: 401, headers: CORS },
      );
    }
    const input = widgetMessageSchema.parse(body);
    const channelUserId = input.user_id || `web_${bookRandomId()}`;
    const result = await handleInbound(resolved.companyId, {
      channel: "web",
      channelUserId,
      eventType: input.ref ? "ref" : "message",
      text: input.message || undefined,
      ref: input.ref,
    }, { nicheId: resolved.nicheId });

    return Response.json(
      {
        success: true,
        data: {
          session_id: channelUserId,
          messages: result.messages,
          lead_captured: result.leadCaptured,
          contact_id: result.contactId,
        },
      },
      { headers: CORS },
    );
  } catch (err) {
    const res = handleApiError(err);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  }
}

function bookRandomId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export const GET = async () => ok({ widget: true });
