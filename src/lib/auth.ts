import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { apiKeys } from "@/db/schema";
import { forbidden, unauthorized } from "./errors";
import { touchApiKey } from "./services";

export interface AuthContext {
  /** Empresa vinculada a chave; null = chave global. */
  companyId: string | null;
  keyName: string;
  via: "env" | "db";
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function extractApiKey(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerKey =
    request.headers.get("x-api-key") ?? request.headers.get("x-crm-api-key");
  return headerKey?.trim() || null;
}

function envKeys(): string[] {
  return (process.env.CRM_API_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * Autentica via API Key (Bearer ou X-API-Key):
 * 1) chaves declaradas em CRM_API_KEYS (ambiente)
 * 2) chaves gravadas em crm_multi.api_keys (hash SHA-256, escopo por empresa)
 */
export async function authenticate(request: Request): Promise<AuthContext> {
  const presented = extractApiKey(request);
  if (!presented) throw unauthorized();

  const forcedCompany = process.env.INTEGRATION_COMPANY_ID?.trim() || null;
  for (const key of envKeys()) {
    if (safeEqual(presented, key)) {
      return { companyId: forcedCompany, keyName: "env:CRM_API_KEYS", via: "env" };
    }
  }

  const hash = createHash("sha256").update(presented).digest("hex");
  const rows = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, hash))
    .limit(1);
  const row = rows[0];
  if (row && row.isActive) {
    await touchApiKey(row.id).catch(() => undefined);
    return { companyId: row.companyId, keyName: row.name, via: "db" };
  }

  throw unauthorized();
}

/** Garante que a chave (se restrita a uma empresa) so acessa aquela empresa. */
export function assertCompanyScope(auth: AuthContext, companyId?: string | null) {
  if (auth.companyId && companyId && auth.companyId !== companyId) {
    throw forbidden("Esta API Key esta restrita a outra empresa.");
  }
}

/** Escopo efetivo de leitura: chave restrita forca a propria empresa. */
export function scopedCompanyId(auth: AuthContext, requested?: string | null): string | undefined {
  if (auth.companyId) return auth.companyId;
  return requested ?? undefined;
}
