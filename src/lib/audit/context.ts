import { headers } from "next/headers";
import type { AuditSource } from "@/db/schema";
import type { CurrentUser } from "@/lib/current-user";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session-token";
import { logger } from "./logger";
import {
  recordAudit,
  systemActor,
  type AuditActor,
  type RecordAuditInput,
} from "./store";

/**
 * Contexto de auditoria por requisição/ação: `requestId` (correlaciona
 * eventos, logs e respostas), IP, user-agent, origem e ator da sessão.
 *
 * - Rotas: `contextFromRequest(request)` / `actorFromRequest(request)`.
 * - Server actions e componentes: `contextFromCurrentRequest()` (next/headers)
 *   + `actorFromCurrentUser(user)`.
 * - Escrita tolerante a falha: `auditBestEffort` loga e segue (a auditoria
 *   nunca derruba o fluxo principal, exceto quando o chamador usa
 *   `recordAudit` dentro da própria transação, como em admin-apps).
 */

export interface AuditRequestContext {
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
  source: AuditSource;
}

export function newRequestId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const cleanHeader = (value: string | null | undefined, max = 512): string | null => {
  const v = value?.trim();
  return v ? v.slice(0, max) : null;
};

export function clientIpFrom(headersLike: Headers): string | null {
  const forwarded = headersLike.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  return (
    cleanHeader(headersLike.get("x-real-ip"), 64) ??
    cleanHeader(headersLike.get("cf-connecting-ip"), 64) ??
    cleanHeader(headersLike.get("true-client-ip"), 64)
  );
}

export function contextFromRequest(request: Request, source: AuditSource = "api"): AuditRequestContext {
  const incomingId = cleanHeader(request.headers.get("x-request-id"), 120);
  return {
    requestId: incomingId ?? newRequestId(),
    ip: clientIpFrom(request.headers),
    userAgent: cleanHeader(request.headers.get("user-agent")),
    source,
  };
}

/** Contexto da requisição atual (server actions/componentes via next/headers). */
export async function contextFromCurrentRequest(source: AuditSource = "ui"): Promise<AuditRequestContext> {
  try {
    const h = await headers();
    return {
      requestId: cleanHeader(h.get("x-request-id"), 120) ?? newRequestId(),
      ip: clientIpFrom(h),
      userAgent: cleanHeader(h.get("user-agent")),
      source,
    };
  } catch {
    return { requestId: newRequestId(), ip: null, userAgent: null, source };
  }
}

function sessionTokenFrom(request: Request): string | undefined {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return undefined;
}

/** Ator resolvedido do cookie de sessão (sem bater no banco) + anônimo padrão. */
export async function actorFromRequest(request: Request): Promise<AuditActor> {
  const payload = await verifySessionToken(sessionTokenFrom(request));
  if (!payload) return { type: "anonymous", id: null, label: "Anônimo" };
  return { type: "user", id: payload.sub, label: payload.email, role: payload.role };
}

export function actorFromCurrentUser(user: CurrentUser | null): AuditActor {
  if (!user) return { type: "anonymous", id: null, label: "Anônimo" };
  return { type: "user", id: user.id, label: user.email, role: user.role };
}

/**
 * Escopo de empresa para leituras: usuário restrito à empresa só acessa a
 * dela; admin global lê tudo (undefined = sem restrição).
 */
export function scopeCompanyIdForUser(user: CurrentUser | null): string | undefined {
  return user?.companyId ?? undefined;
}

export type AuditInputWithContext = Omit<RecordAuditInput, "actor" | "ip" | "userAgent" | "requestId" | "source"> & {
  context?: AuditRequestContext;
};

/**
 * Grava com tolerância a falha: qualquer erro vira log estruturado e a
 * função retorna null (fluxos best-effort — login, ações de usuário etc.).
 */
export async function auditBestEffort(input: RecordAuditInput): Promise<void> {
  try {
    await recordAudit(input);
  } catch (err) {
    logger.child({ module: "audit" }).error("falha ao gravar evento de auditoria", {
      action: input.action,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Atalho para server actions: ator do usuário + contexto da requisição atual. */
export async function auditCurrentUserAction(
  user: CurrentUser | null,
  input: Omit<RecordAuditInput, "actor" | "ip" | "userAgent" | "requestId" | "source">,
  source: AuditSource = "ui",
): Promise<void> {
  const ctx = await contextFromCurrentRequest(source);
  await auditBestEffort({
    ...input,
    actor: actorFromCurrentUser(user),
    companyId: input.companyId ?? user?.companyId ?? null,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    source: ctx.source,
  });
}

export { systemActor };
