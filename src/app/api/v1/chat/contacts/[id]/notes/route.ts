import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { recordChatActivity } from "@/lib/chat/contacts";
import { chatContext, notFound } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ content: z.string().trim().min(1).max(5000) });

/** POST /api/v1/chat/contacts/{id}/notes {content} — nota interna (timeline). */
export async function POST(request: Request, { params }: Params) {
  try {
    const { auth, companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const { content } = schema.parse(body);
    const [lead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    if (!lead || lead.companyId !== companyId) throw notFound("Contato não encontrado.");
    await recordChatActivity(id, "note", content, null, { author: auth.userId ?? auth.keyName });
    return ok({ noted: true }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
