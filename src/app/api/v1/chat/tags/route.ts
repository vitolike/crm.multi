import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { chatTagDefs, leads } from "@/db/schema";
import { handleApiError, ok, okList, readJson } from "@/lib/api-response";
import { chatContext } from "@/lib/chat/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  color: z.string().trim().max(20).optional().nullable(),
});

/** GET /api/v1/chat/tags — definições + contagem de uso (balanceada nas tags dos leads). */
export async function GET(request: Request) {
  try {
    const { companyId } = await chatContext(request);
    const defs = await db
      .select()
      .from(chatTagDefs)
      .where(eq(chatTagDefs.companyId, companyId))
      .orderBy(asc(chatTagDefs.name));

    // Contagem de uso escaneando metadata.tags dos leads da empresa (limite 5000).
    const leadRows = await db
      .select({ metadata: leads.metadata })
      .from(leads)
      .where(eq(leads.companyId, companyId))
      .limit(5000);
    const counts = new Map<string, number>();
    for (const row of leadRows) {
      const tags = Array.isArray((row.metadata as { tags?: unknown })?.tags)
        ? ((row.metadata as { tags: string[] }).tags)
        : [];
      const seen = new Set<string>();
      for (const t of tags) {
        const key = String(t).toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }

    // Inclui tags em uso que ainda não têm definição (auto-registro visual).
    const items: Array<{
      id: string | null;
      company_id: string;
      name: string;
      color: string | null;
      lead_count: number;
      defined: boolean;
    }> = defs.map((d) => ({
      id: d.id,
      company_id: d.companyId,
      name: d.name,
      color: d.color,
      lead_count: counts.get(d.name.toLowerCase()) ?? 0,
      defined: true,
    }));
    const definedKeys = new Set(defs.map((d) => d.name.toLowerCase()));
    for (const [key, count] of counts.entries()) {
      if (!definedKeys.has(key)) {
        items.push({ id: null, company_id: companyId, name: key, color: null, lead_count: count, defined: false });
      }
    }
    items.sort((a, b) => b.lead_count - a.lead_count || a.name.localeCompare(b.name));
    return okList(items, { page: 1, limit: items.length || 1, total: items.length, pages: 1 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/v1/chat/tags {name, color?} */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const { companyId } = await chatContext(request, typeof body.company_id === "string" ? body.company_id : null);
    const input = createSchema.parse(body);
    const [created] = await db
      .insert(chatTagDefs)
      .values({ companyId, name: input.name, color: input.color ?? null })
      .onConflictDoNothing()
      .returning();
    if (created) return ok({ id: created.id, name: created.name, color: created.color }, 201);
    const rows = await db.select().from(chatTagDefs).where(eq(chatTagDefs.companyId, companyId));
    const found = rows.find((d) => d.name.toLowerCase() === input.name.toLowerCase());
    return ok(found ? { id: found.id, name: found.name, color: found.color } : { name: input.name });
  } catch (err) {
    return handleApiError(err);
  }
}
