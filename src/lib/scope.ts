import { cookies } from "next/headers";
import { COMPANY_COOKIE, NICHE_COOKIE } from "./scope-cookies";

export { COMPANY_COOKIE, NICHE_COOKIE } from "./scope-cookies";

export interface Scope {
  companyId?: string;
  nicheId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getScope(): Promise<Scope> {
  const store = await cookies();
  const company = store.get(COMPANY_COOKIE)?.value;
  const niche = store.get(NICHE_COOKIE)?.value;
  return {
    companyId: company && UUID_RE.test(company) ? company : undefined,
    nicheId: niche && UUID_RE.test(niche) ? niche : undefined,
  };
}
