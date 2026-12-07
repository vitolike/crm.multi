import { and, desc, eq, ilike, isNotNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { handleApiError, okList } from "@/lib/api-response";
import { getContactTags } from "@/lib/chat/contacts";
import { chatContext } from "@/lib/chat/http";
import { chatContactToApi } from "@/lib/chat/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  tag: z.string().trim().max(120).optional(),
  status: z.string().trim().max(80).optional(),
  channel: z.string().trim().max(40).optional(),
  active_only: z.enum(["true", "false"]).optional(),
  all: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/**
 * GET /api/v1/chat/contacts — contatos do chat (assinantes).
 * Por padrão apenas quem tem canal de chat; ?all=true inclui todos os leads.
 */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const url = new URL(request.url);
    const query = listQuery.parse(Object.fromEntries(url.searchParams));

    const conditions = [eq(leads.companyId, companyId)];
    if (query.all !== "true") conditions.push(isNotNull(leads.chatChannel));
    if (query.channel) conditions.push(eq(leads.chatChannel, query.channel));
    if (query.status) conditions.push(eq(leads.status, query.status));
    if (query.q) {
      const like = `%${query.q}%`;
      conditions.push(or(ilike(leads.name, like), ilike(leads.email, like), ilike(leads.phone, like))!);
    }

    let rows = await db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(desc(leads.lastInteractionAt))
      .limit(1000);

    if (query.tag) {
      const wanted = query.tag.toLowerCase();
      rows = rows.filter((r) => getContactTags(r).some((t) => t.toLowerCase() === wanted));
    }
    if (query.active_only === "true") {
      const cutoff = Date.now() - 30 * 24 * 3600_000;
      rows = rows.filter((r) => r.lastInteractionAt && new Date(r.lastInteractionAt).getTime() >= cutoff);
    }

    const total = rows.length;
    const page = query.page;
    const limit = query.limit;
    const items = rows.slice((page - 1) * limit, page * limit).map(chatContactToApi);
    return okList(items, { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    return handleApiError(err);
  }
}
