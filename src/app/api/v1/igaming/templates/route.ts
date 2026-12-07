import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igTemplates } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { actorOfIg, assertCanWriteIg, igContext } from "@/lib/igaming/http";
import { audit } from "@/lib/igaming/core";
import { conflict } from "@/lib/errors";
import { templateCreateSchema } from "@/lib/igaming/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/templates?channel= */
export async function GET(request: Request) {
  try {
    const { companyId } = await igContext(request);
    const channel = new URL(request.url).searchParams.get("channel");
    const rows = await db.select().from(igTemplates)
      .where(and(eq(igTemplates.companyId, companyId), ...(channel ? [eq(igTemplates.channel, channel)] : [])))
      .orderBy(desc(igTemplates.updatedAt)).limit(200);
    return ok(rows.map((t) => ({
      id: t.id, channel: t.channel, template_key: t.templateKey, name: t.name,
      subject: t.subject, body: t.body, version: t.version, is_active: t.isActive,
    })));
  } catch (err) { return handleApiError(err); }
}

/** POST /api/v1/igaming/templates — template versionado por canal+chave. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await igContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWriteIg(ctx);
    const input = templateCreateSchema.parse(body);
    const [existing] = await db.select().from(igTemplates)
      .where(and(eq(igTemplates.companyId, ctx.companyId), eq(igTemplates.channel, input.channel), eq(igTemplates.templateKey, input.template_key))).limit(1);
    if (existing) {
      const [row] = await db.update(igTemplates).set({
        name: input.name, subject: input.subject, body: input.body,
        version: existing.version + 1, isActive: true, updatedAt: new Date(),
      }).where(eq(igTemplates.id, existing.id)).returning();
      await audit(ctx.companyId, actorOfIg(ctx), "template.updated", "ig_template", row.id, { version: row.version });
      return ok({ id: row.id, channel: row.channel, template_key: row.templateKey, version: row.version }, 200);
    }
    const [row] = await db.insert(igTemplates).values({
      companyId: ctx.companyId, channel: input.channel, templateKey: input.template_key,
      name: input.name, subject: input.subject, body: input.body,
    }).returning().catch(() => { throw conflict("Template duplicado."); });
    await audit(ctx.companyId, actorOfIg(ctx), "template.created", "ig_template", row.id, { channel: row.channel, template_key: row.templateKey });
    return ok({ id: row.id, channel: row.channel, template_key: row.templateKey, version: row.version }, 201);
  } catch (err) { return handleApiError(err); }
}
