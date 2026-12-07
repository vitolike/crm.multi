import { cxContext, assertCanWrite, actorOf } from "@/lib/cx/http";
import type { ChatCtx } from "@/lib/chat/http";

/**
 * Contexto iGaming: mesma autenticação da CX (API Key OU sessão do painel)
 * e tenant = companies. RBAC atual do CRM (admin/operator/viewer) mapeia:
 * admin ≈ admin, operator ≈ campaign manager, viewer ≈ analyst/auditor
 * (somente leitura; exports mascaram PII fora do admin).
 */
export async function igContext(request: Request, companyIdHint?: string | null): Promise<ChatCtx> {
  return cxContext(request, companyIdHint);
}

export function assertCanWriteIg(ctx: ChatCtx): void {
  assertCanWrite(ctx);
}

export function actorOfIg(ctx: ChatCtx): string {
  return actorOf(ctx);
}

/** Chave de idempotência de escrita (header Idempotency-Key), quando enviada. */
export function idempotencyKeyOf(request: Request): string | null {
  return request.headers.get("idempotency-key")?.trim() || null;
}

export function isAdminCtx(ctx: ChatCtx): boolean {
  return ctx.auth.via === "session" && ctx.auth.role === "admin";
}
