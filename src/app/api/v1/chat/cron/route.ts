import { timingSafeEqual } from "node:crypto";
import { handleApiError, ok } from "@/lib/api-response";
import { processDueChatJobs } from "@/lib/chat/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * POST /api/v1/chat/cron — processa delays de fluxo, sequences e broadcasts
 * agendados. Protegido por CRON_SECRET (header x-cron-secret) ou API Key.
 * Configure um cron externo (Vercel Cron, cron do servidor) a cada minuto.
 */
export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim() || "";
    const presented = request.headers.get("x-cron-secret") || "";
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || "";
    const okSecret = secret && presented && safeEqual(presented, secret);
    let okKey = false;
    if (!okSecret && bearer) {
      const { authenticate } = await import("@/lib/auth");
      okKey = await authenticate(request).then(() => true).catch(() => false);
    }
    if (!okSecret && !okKey) {
      return Response.json({ success: false, error: { code: "unauthorized", message: "Segredo de cron inválido." } }, { status: 401 });
    }
    const result = await processDueChatJobs(100);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export const GET = POST;
