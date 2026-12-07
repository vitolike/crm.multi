import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { cxBotConversations } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { cxContext } from "@/lib/cx/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { companyId } = await cxContext(request);
    const convs = await db.select().from(cxBotConversations).where(eq(cxBotConversations.companyId, companyId));
    const contained = convs.filter((c) => c.contained).length;
    return ok({
      total_conversations: convs.length,
      containment_rate: convs.length ? Math.round((contained / convs.length) * 10000) / 10000 : 0,
      transfers: convs.length - contained,
      total_cost: Math.round(convs.reduce((a, c) => a + c.cost, 0) * 10000) / 10000,
    });
  } catch (err) { return handleApiError(err); }
}
