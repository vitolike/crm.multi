import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTranscriptions } from "@/db/schema";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { cxContext, assertCanWrite } from "@/lib/cx/http";
import { redactPii } from "@/lib/cx/domain";
import { notFound } from "@/lib/errors";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  speaker: z.string().max(100).default("unknown"),
  start: z.number().default(0),
  end: z.number().default(0),
  text: z.string().max(10000).default(""),
  confidence: z.number().min(0).max(1).default(0.95),
  final: z.boolean().default(true),
});

/** POST /api/v1/cx/transcriptions/:id/segments — chunk parcial/final (streaming REST). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const ctx = await cxContext(request, typeof body.company_id === "string" ? body.company_id : null);
    assertCanWrite(ctx);
    const { id } = await params;
    const input = schema.parse(body);
    const [session] = await db.select().from(cxTranscriptions)
      .where(and(eq(cxTranscriptions.id, id), eq(cxTranscriptions.companyId, ctx.companyId))).limit(1);
    if (!session) throw notFound("Transcrição");
    const segment = {
      speaker: input.speaker, start: input.start, end: input.end,
      text: redactPii(input.text), confidence: input.confidence, final: input.final,
    };
    const segments = [...(((session.segments ?? []) as Array<Record<string, unknown>>)), segment];
    const summary = input.final ? segments.map((s) => String(s.text ?? "")).join(" ").slice(0, 300) : session.summary;
    await db.update(cxTranscriptions).set({ segments, summary }).where(eq(cxTranscriptions.id, id));
    return ok({ segment, segments_count: segments.length, summary });
  } catch (err) { return handleApiError(err); }
}
