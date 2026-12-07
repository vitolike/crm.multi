import { cookies } from "next/headers";
import { getCurrentUser } from "./current-user";
import { COMPANY_COOKIE, NICHE_COOKIE } from "./scope-cookies";
import type { UserRole } from "@/db/schema";

export { COMPANY_COOKIE, NICHE_COOKIE } from "./scope-cookies";

export interface Scope {
  companyId?: string;
  nicheId?: string;
  role?: UserRole;
  userId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Escopo global (empresa/nicho). Se o usuario logado estiver restrito a uma
 * empresa, ela prevalece sobre o cookie do seletor do topo.
 */
export async function getScope(): Promise<Scope> {
  const store = await cookies();
  const company = store.get(COMPANY_COOKIE)?.value;
  const niche = store.get(NICHE_COOKIE)?.value;

  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }

  return {
    companyId: user?.companyId ?? (company && UUID_RE.test(company) ? company : undefined),
    nicheId: niche && UUID_RE.test(niche) ? niche : undefined,
    role: user?.role,
    userId: user?.id,
  };
}
