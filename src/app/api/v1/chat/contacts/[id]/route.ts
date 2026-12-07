import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { leadActivities, leads } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { setContactField } from "@/lib/chat/contacts";
import { chatContext, notFound } from "@/lib/chat/http";
import { chatContactToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function loadOwned(companyId: string, id: string) {
  const [row] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  if (!row || row.companyId !== companyId) throw notFound("Contato não encontrado.");
  return row;
}

const patchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(200).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  gender: z.string().trim().max(20).optional().nullable(),
  timezone: z.string().trim().max(60).optional().nullable(),
  language: z.string().trim().max(20).optional().nullable(),
  intent: z.string().trim().max(200).optional().nullable(),
  custom_fields: z.record(z.any()).optional(),
});

/** GET /api/v1/chat/contacts/{id} — perfil + atividades recentes. */
export async function GET(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const lead = await loadOwned(companyId, id);
    const activities = await db
      .select()
      .from(leadActivities)
      .where(eq(leadActivities.leadId, id))
      .orderBy(desc(leadActivities.createdAt))
      .limit(50);
    return ok({
      ...chatContactToApi(lead),
      activities: activities.map((a) => ({
        id: a.id,
        type: a.type,
        title: a.title,
        description: a.description,
        actor: a.actor,
        created_at: a.createdAt,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PATCH /api/v1/chat/contacts/{id} — atualiza campos do perfil/customizados. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { companyId } = await chatContext(request);
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    const input = patchSchema.parse(body);
    let lead = await loadOwned(companyId, id);
    const apply = async (field: string, value: unknown) => {
      if (value === undefined) return;
      lead = await setContactField(lead, field, value);
    };
    await apply("name", input.name);
    await apply("email", input.email);
    await apply("phone", input.phone);
    await apply("gender", input.gender);
    await apply("timezone", input.timezone);
    await apply("language", input.language);
    await apply("intent", input.intent);
    if (input.custom_fields) {
      for (const [k, v] of Object.entries(input.custom_fields)) await apply(k, v);
    }
    return ok(chatContactToApi(lead));
  } catch (err) {
    return handleApiError(err);
  }
}
