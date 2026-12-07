import { cache } from "react";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users, type UserRole } from "@/db/schema";
import { AppError } from "./errors";
import { SESSION_COOKIE, verifySessionToken } from "./session-token";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  companyId: string | null;
}

/**
 * Usuario logado (payload do cookie + registro atual no banco). Server-only.
 * cache() do React: 1 query por request, nao importa quantas telas/layout
 * chamem (layout + getScope + pagina repetiam a mesma consulta 3x).
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const store = await cookies();
  const payload = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!payload) return null;
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.id, payload.sub))
    .limit(1);
  const user = rows[0];
  if (!user || !user.isActive) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    companyId: user.companyId,
  };
});

/** Exige usuario autenticado com um dos papeis; lanca AppError (401/403). */
export async function requireRole(roles: UserRole[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, "unauthorized", "Sessao invalida. Faca login novamente.");
  if (!roles.includes(user.role)) {
    throw new AppError(403, "forbidden", "Voce nao tem permissao para esta acao.");
  }
  return user;
}
