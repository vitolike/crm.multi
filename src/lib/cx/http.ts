import { chatContext, type ChatCtx } from "@/lib/chat/http";
import { forbidden } from "@/lib/errors";

/**
 * Contexto CX: reaproveita a autenticação do módulo de chat (API Key OU
 * sessão do painel) e o escopo por empresa (tenant = companies).
 */
export async function cxContext(request: Request, companyIdHint?: string | null): Promise<ChatCtx> {
  return chatContext(request, companyIdHint);
}

/** Escrita via sessão exige operator/admin; API Key pode escrever (integrações). */
export function assertCanWrite(ctx: ChatCtx): void {
  if (ctx.auth.via === "session" && ctx.auth.role === "viewer") {
    throw forbidden("Perfil visualizador não pode alterar dados.");
  }
}

export function actorOf(ctx: ChatCtx): string {
  return ctx.auth.via === "session" ? ctx.auth.userId ?? ctx.auth.keyName : ctx.auth.keyName;
}
