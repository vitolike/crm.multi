import { AppError } from "@/lib/errors";
import { authenticateChat, requireCompanyId, type ChatAuth } from "./auth";

export interface ChatCtx {
  auth: ChatAuth;
  companyId: string;
}

/** Autentica (API key ou sessão) e resolve a empresa (query/body company_id). */
export async function chatContext(request: Request, companyIdHint?: string | null): Promise<ChatCtx> {
  const auth = await authenticateChat(request);
  const url = new URL(request.url);
  const companyId = requireCompanyId(auth, companyIdHint ?? url.searchParams.get("company_id"));
  return { auth, companyId };
}

export function badRequest(message: string): AppError {
  return new AppError(400, "bad_request", message);
}

export function notFound(message = "Não encontrado."): AppError {
  return new AppError(404, "not_found", message);
}
