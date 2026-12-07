import type { LogLevel } from "@/db/schema";
import { describeError, levelAtLeast, parseLogLevel, redactDetail } from "./domain";
import { writeAppLog } from "./store";

/**
 * Logger estruturado da aplicação.
 *
 * - Console: linha JSON `{ts, level, module, message, meta, requestId...}`
 *   (error/fatal → stderr, warn → stderr, demais → stdout) — pronta para
 *   agregadores (Docker/Vercel/Loki).
 * - Banco: persiste em `crm_multi.app_logs` em modo fire-and-forget (nunca
 *   lança nem bloqueia a resposta; falha de persistência é silenciosa para
 *   não criar loop de logs).
 * - Nível mínimo: `AUDIT_LOG_LEVEL` (padrão: debug em dev, info em produção).
 *   Segredos em `meta` são redigidos antes de console e banco.
 *
 * Uso: `logger.info("leads", "lead criado", { leadId })`,
 * `logger.child({ module: "api", requestId }).warn(...)`,
 * `logError("api", err, { action: "leads.create" })`.
 */

export interface LogBindings {
  module?: string;
  companyId?: string | null;
  userId?: string | null;
  requestId?: string | null;
}

export function configuredMinLevel(): LogLevel {
  return parseLogLevel(
    process.env.AUDIT_LOG_LEVEL,
    process.env.NODE_ENV === "production" ? "info" : "debug",
  );
}

interface EmitInput {
  level: LogLevel;
  module: string;
  message: string;
  meta?: Record<string, unknown>;
  error?: string;
  stack?: string;
  companyId?: string | null;
  userId?: string | null;
  requestId?: string | null;
}

function emit(input: EmitInput): void {
  if (!levelAtLeast(input.level, configuredMinLevel())) return;
  const meta = redactDetail(input.meta ?? {});
  const line: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level: input.level,
    module: input.module,
    message: input.message,
  };
  if (Object.keys(meta).length > 0) line.meta = meta;
  if (input.error) line.error = input.error;
  if (input.requestId) line.requestId = input.requestId;
  if (input.companyId) line.companyId = input.companyId;
  if (input.userId) line.userId = input.userId;

  const text = JSON.stringify(line);
  if (input.level === "error" || input.level === "fatal" || input.level === "warn") {
    console.error(text);
  } else {
    console.log(text);
  }

  if (process.env.AUDIT_ENABLED === "false") return;
  void writeAppLog({
    level: input.level,
    module: input.module,
    message: input.message,
    meta,
    error: input.error ?? null,
    stack: input.stack ?? null,
    companyId: input.companyId ?? null,
    userId: input.userId ?? null,
    requestId: input.requestId ?? null,
  }).catch(() => {
    /* persistência é best-effort: nunca quebra quem logou */
  });
}

export interface BoundLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  fatal(message: string, meta?: Record<string, unknown>): void;
  child(bindings: LogBindings): BoundLogger;
}

function makeLogger(bindings: LogBindings): BoundLogger {
  const send = (level: LogLevel, message: string, meta?: Record<string, unknown>) =>
    emit({ level, module: bindings.module ?? "app", message, meta, ...bindings });
  return {
    debug: (m, meta) => send("debug", m, meta),
    info: (m, meta) => send("info", m, meta),
    warn: (m, meta) => send("warn", m, meta),
    error: (m, meta) => send("error", m, meta),
    fatal: (m, meta) => send("fatal", m, meta),
    child: (extra) => makeLogger({ ...bindings, ...extra }),
  };
}

export const logger: BoundLogger = makeLogger({ module: "app" });

/** Loga um erro desconhecido com mensagem/stack/código extraídos. */
export function logError(
  module: string,
  err: unknown,
  meta?: Record<string, unknown>,
  bindings?: LogBindings,
): void {
  const described = describeError(err);
  emit({
    level: "error",
    module,
    message: described.error || "erro não tratado",
    meta: { ...meta, ...(described.code ? { code: described.code } : {}) },
    error: described.error,
    stack: described.stack,
    companyId: bindings?.companyId ?? null,
    userId: bindings?.userId ?? null,
    requestId: bindings?.requestId ?? null,
  });
}
