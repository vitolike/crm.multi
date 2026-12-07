import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatChannelConnections } from "@/db/schema";
import { authenticate } from "@/lib/auth";
import { getCurrentUser } from "@/lib/current-user";
import { AppError, forbidden, unauthorized } from "@/lib/errors";

export interface ChatAuth {
  /** Empresa vinculada (chave restrita ou usuário); null = chave global. */
  companyId: string | null;
  userId?: string;
  role?: string;
  keyName: string;
  via: "api" | "session";
}

/**
 * Autentica chamadas de chat: API Key (integrações) OU sessão do painel (UI).
 * A sessão é resolvida a partir do cookie (getCurrentUser usa next/headers).
 */
export async function authenticateChat(request: Request): Promise<ChatAuth> {
  try {
    const a = await authenticate(request);
    return { companyId: a.companyId, keyName: a.keyName, via: "api" };
  } catch {
    const user = await getCurrentUser().catch(() => null);
    if (user) {
      return { companyId: user.companyId, userId: user.id, role: user.role, keyName: user.email, via: "session" };
    }
    throw unauthorized();
  }
}

/** Empresa efetiva: a da chave/usuário tem precedência; exige company_id se global. */
export function requireCompanyId(auth: ChatAuth, requested?: string | null): string {
  if (auth.companyId) {
    if (requested && requested !== auth.companyId) {
      throw forbidden("Esta credencial está restrita a outra empresa.");
    }
    return auth.companyId;
  }
  if (!requested) {
    throw new AppError(400, "company_required", "Informe company_id (chave global sem empresa vinculada).");
  }
  return requested;
}

/** Resolve a empresa dona de uma chave pública do widget (canal web). */
export async function resolveWidgetCompany(publicKey: string): Promise<{ companyId: string; nicheId: string | null } | null> {
  if (!publicKey) return null;
  const [row] = await db
    .select()
    .from(chatChannelConnections)
    .where(and(eq(chatChannelConnections.channel, "web"), sql`${chatChannelConnections.config}->>'public_key' = ${publicKey}`))
    .limit(1);
  if (!row) return null;
  const config = (row.config ?? {}) as Record<string, unknown>;
  return {
    companyId: row.companyId,
    nicheId: typeof config.niche_id === "string" ? config.niche_id : null,
  };
}

/** Garante (e retorna) a chave pública do widget do canal web da empresa. */
export async function ensureWidgetPublicKey(companyId: string): Promise<string> {
  const [row] = await db
    .select()
    .from(chatChannelConnections)
    .where(and(eq(chatChannelConnections.companyId, companyId), eq(chatChannelConnections.channel, "web")))
    .limit(1);
  const config = (row?.config ?? {}) as Record<string, unknown>;
  const existing = typeof config.public_key === "string" ? config.public_key : "";
  if (existing) return existing;
  const key = "ck_" + randomBytes(18).toString("hex");
  const nextConfig = { ...config, public_key: key };
  if (row) {
    await db.update(chatChannelConnections).set({ config: nextConfig, updatedAt: new Date() }).where(eq(chatChannelConnections.id, row.id));
  } else {
    await db.insert(chatChannelConnections).values({
      companyId,
      channel: "web",
      status: "connected",
      config: nextConfig,
      connectedAt: new Date(),
    });
  }
  return key;
}
