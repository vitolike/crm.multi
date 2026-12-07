import { assertCompanyScope, authenticate, type AuthContext } from "./auth";
import { getCampaignDetail } from "./campaigns";
import type { Campaign } from "@/db/schema";

/** Autentica a API Key e garante o escopo de empresa da campanha (:id). */
export async function authenticateCampaign(
  request: Request,
  id: string,
): Promise<{ auth: AuthContext; campaign: Campaign }> {
  const auth = await authenticate(request);
  const { campaign } = await getCampaignDetail(id);
  assertCompanyScope(auth, campaign.companyId);
  return { auth, campaign };
}

/** Le o corpo JSON opcional (vazio -> {}); JSON invalido lanca erro de parse. */
export async function readOptionalJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}
