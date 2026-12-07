import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "./errors";
import { logError } from "./audit/logger";

/** Sucesso padrao: { success: true, data, message? } */
export function ok<T>(data: T, status = 200, message?: string) {
  return NextResponse.json(
    { success: true, data, ...(message ? { message } : {}) },
    { status },
  );
}

/** Lista paginada padrao: { success, data, pagination } */
export function okList<T>(
  items: T[],
  pagination: { page: number; limit: number; total: number; pages: number; next_cursor?: string | null },
) {
  return NextResponse.json({ success: true, data: items, pagination });
}

/** Erro padrao: { success: false, error: { code, message, details } } */
export function fail(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json(
    { success: false, error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status },
  );
}

export function handleApiError(err: unknown) {
  if (err instanceof ZodError) {
    return fail(422, "invalid_payload", "Payload invalido.", err.flatten());
  }
  if (err instanceof AppError) {
    if (err.status >= 500) logError("api", err, { code: err.code, status: err.status });
    return fail(err.status, err.code, err.message, err.details);
  }
  // Erros do PostgreSQL (postgres.js aninha em `cause`)
  const pgCode =
    (err as { code?: string })?.code ??
    (err as { cause?: { code?: string } })?.cause?.code;
  if (pgCode === "23503") {
    return fail(422, "unprocessable_entity", "Referencia invalida (empresa/nicho inexistente).");
  }
  if (pgCode === "23505") {
    return fail(409, "conflict", "Registro duplicado (violacao de unicidade).");
  }
  // Log estruturado (console + crm_multi.app_logs, fire-and-forget).
  logError("api", err, { code: "internal_error", status: 500 });
  return fail(500, "internal_error", "Erro interno do servidor.");
}

/** Le e valida JSON do corpo; lanca AppError 400 se nao for JSON valido. */
export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new AppError(400, "invalid_json", "Corpo da requisicao nao e JSON valido.");
  }
}
