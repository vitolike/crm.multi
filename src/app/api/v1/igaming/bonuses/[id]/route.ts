import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { igBonuses } from "@/db/schema";
import { handleApiError, ok } from "@/lib/api-response";
import { igContext } from "@/lib/igaming/http";
import { notFound } from "@/lib/errors";
import { bonusToApi, getBonusRow } from "@/lib/igaming/serializers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/igaming/bonuses/:id */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await igContext(request);
    const { id } = await params;
    return ok(bonusToApi(await getBonusRow(companyId, id)));
  } catch (err) { return handleApiError(err); }
}
