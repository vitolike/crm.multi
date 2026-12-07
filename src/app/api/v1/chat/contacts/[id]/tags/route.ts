import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { addContactTags, removeContactTags, runTagAutomations } from "@/lib/chat/contacts";
import { chatContext, notFound } from "@/lib/chat/http";
import { chatContactToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  add: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  remove: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
});

/** POST /api/v1/chat/contacts/{id}/tags {add:[], remove:[]} */
export async function POST(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = schema.parse(body);
    const [lead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    if (!lead || lead.companyId !== companyId) throw notFound("Contato não encontrado.");

    let current = lead;
    if (input.remove?.length) current = await removeContactTags(current, input.remove);
    let added: string[] = [];
    if (input.add?.length) {
      const res = await addContactTags(current, input.add);
      current = res.lead;
      added = res.added;
    }
    if (added.length) await runTagAutomations(companyId, current, added);
    return ok(chatContactToApi(current));
  } catch (err) {
    return handleApiError(err);
  }
}
