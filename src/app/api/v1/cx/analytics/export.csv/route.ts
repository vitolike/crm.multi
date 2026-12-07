import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxTickets } from "@/db/schema";
import { cxContext } from "@/lib/cx/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s.includes(",") || s.includes('"') || s.includes("\n")
    ? `"${s.replace(/"/g, '""')}"` : s;
}

/** GET /api/v1/cx/analytics/export.csv — streaming de tickets (anti CSV-injection). */
export async function GET(request: Request) {
  const { companyId } = await cxContext(request);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode("ticket_id,subject,status,channel,priority,created_at\n"));
      const rows = await db.select().from(cxTickets).where(eq(cxTickets.companyId, companyId));
      let chunk = "";
      for (const t of rows) {
        chunk += [t.id, t.subject, t.status, t.channel, t.priority, t.createdAt.toISOString()].map(csvCell).join(",") + "\n";
        if (chunk.length > 8192) { controller.enqueue(encoder.encode(chunk)); chunk = ""; }
      }
      if (chunk) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=cx-tickets.csv",
    },
  });
}
