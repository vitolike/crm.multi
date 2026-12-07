import { and, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext, actorOf } from "@/lib/cx/http";
import { emitEvent } from "@/lib/cx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/cx/sla/check — varredura de SLA: vencidos (resolution_due ou
 * first_response_due no passado, ainda abertos) emitem sla.breached;
 * vencendo em <1h emite sla.approaching. Idempotente por janela de 1h via
 * checagem de evento recente no outbox é responsabilidade do cron — aqui
 * apenas reporta e emite (uso típico: cron 1/min de baixa frequência).
 */
export async function POST(request: Request) {
  try {
    const ctx = await cxContext(request);
    const now = new Date();
    const soon = new Date(now.getTime() + 3600_000);
    const open = ["new", "open", "pending"] as const;
    const breachedRes = await db.select().from(cxTickets).where(and(
      eq(cxTickets.companyId, ctx.companyId), inArray(cxTickets.status, [...open]),
      isNotNull(cxTickets.resolutionDue), lt(cxTickets.resolutionDue, now),
    ));
    const breachedFr = await db.select().from(cxTickets).where(and(
      eq(cxTickets.companyId, ctx.companyId), inArray(cxTickets.status, [...open]),
      isNotNull(cxTickets.firstResponseDue), lt(cxTickets.firstResponseDue, now),
      isNull(cxTickets.firstRespondedAt),
    ));
    const approaching = await db.select().from(cxTickets).where(and(
      eq(cxTickets.companyId, ctx.companyId), inArray(cxTickets.status, [...open]),
      isNotNull(cxTickets.resolutionDue), lt(cxTickets.resolutionDue, soon),
    ));
    const seen = new Set<string>();
    for (const t of breachedRes) {
      if (seen.has(t.id)) continue; seen.add(t.id);
      await emitEvent(ctx.companyId, actorOf(ctx), "sla.breached", { ticket_id: t.id, kind: "resolution" }, "ticket", t.id);
    }
    for (const t of breachedFr) {
      if (seen.has(t.id)) continue; seen.add(t.id);
      await emitEvent(ctx.companyId, actorOf(ctx), "sla.breached", { ticket_id: t.id, kind: "first_response" }, "ticket", t.id);
    }
    const approachingNew = approaching.filter((t) => !seen.has(t.id));
    for (const t of approachingNew) {
      await emitEvent(ctx.companyId, actorOf(ctx), "sla.approaching", { ticket_id: t.id, resolution_due: t.resolutionDue }, "ticket", t.id);
    }
    return ok({ breached: seen.size, approaching: approachingNew.length, breached_ids: Array.from(seen) });
  } catch (err) {
    return handleApiError(err);
  }
}
