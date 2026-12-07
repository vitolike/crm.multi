import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igMessages } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { notFound, unprocessable } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  provider_message_id: z.string().min(1).max(300),
  status: z.enum(["delivered", "opened", "clicked", "failed", "sent"]),
});

/** POST /api/v1/igaming/messages/webhook {provider_message_id,status} — callback do provedor. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = schema.parse(body);
    const [msg] = await db.select().from(igMessages)
      .where(eq(igMessages.providerMessageId, input.provider_message_id)).limit(1);
    if (!msg || msg.companyId !== ctx.companyId) throw notFound("Mensagem");
    if (msg.status === "clicked" && input.status !== "clicked") {
      throw unprocessable("Status já está em estágio final (clicked).");
    }
    const [row] = await db.update(igMessages).set({ status: input.status, updatedAt: new Date() })
      .where(eq(igMessages.id, msg.id)).returning();
    await audit(ctx.companyId, "provider-webhook", "message.status", "ig_message", msg.id, { status: input.status });
    return ok({ id: row.id, status: row.status, provider_message_id: row.providerMessageId });
  } catch (err) { return handleApiError(err); }
}
