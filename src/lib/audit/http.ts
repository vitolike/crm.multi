import { isSameOriginRequest } from "@/lib/admin-apps-domain";
import type { CurrentUser } from "@/lib/current-user";
import { requireRole } from "@/lib/current-user";
import { AppError } from "@/lib/errors";
import { actorFromCurrentUser, scopeCompanyIdForUser } from "./context";
import type { AuditActor } from "./store";

export type { ScopeCompanyId } from "./store";

/**
 * Guarda HTTP do módulo de Auditoria & Logs (rotas /api/admin/audit/*, fora
 * do matcher do middleware — respondem 401/403 em JSON):
 * sessão válida + papel `admin` e, nas mutações do navegador, Origin do mesmo
 * host (proteção CSRF). Leituras respeitam o escopo de empresa do ator.
 */
export async function requireAuditAdminApi(request: Request): Promise<CurrentUser> {
  const user = await requireRole(["admin"]);
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    if (!isSameOriginRequest(request.headers.get("origin"), request.headers.get("host"))) {
      throw new AppError(
        403,
        "forbidden",
        "Origem da requisição não confere com o host (proteção CSRF).",
      );
    }
  }
  return user;
}

/** Escopo de empresa das leituras (undefined = plataforma/todas). */
export function auditScopeOf(user: CurrentUser): string | undefined {
  return scopeCompanyIdForUser(user);
}

export function auditActorOf(user: CurrentUser): AuditActor {
  return actorFromCurrentUser(user);
}
