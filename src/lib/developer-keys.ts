import { createHash, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { apiKeys, companies } from "@/db/schema";

/**
 * Chaves de API de terceiros (integrações): geradas no painel em
 * /developers, gravadas como hash SHA-256 em crm_multi.api_keys
 * (mesma tabela lida por lib/auth.ts). O texto puro é devolvido
 * SOMENTE na criação — depois só o prefixo é visível.
 */

export interface GeneratedKeyMaterial {
  plainKey: string;
  keyPrefix: string;
  keyHash: string;
}

/** Material criptográfico da chave (puro/testável): crm_ + 48 hex chars. */
export function generateApiKeyMaterial(): GeneratedKeyMaterial {
  const plainKey = `crm_${randomBytes(24).toString("hex")}`;
  return {
    plainKey,
    keyPrefix: plainKey.slice(0, 12),
    keyHash: createHash("sha256").update(plainKey).digest("hex"),
  };
}

export function hashApiKey(plainKey: string): string {
  return createHash("sha256").update(plainKey).digest("hex");
}

export interface ApiKeyListItem {
  id: string;
  name: string;
  keyPrefix: string;
  companyId: string | null;
  companyName: string | null;
  isActive: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export async function listApiKeys(): Promise<ApiKeyListItem[]> {
  const rows = await db
    .select({ key: apiKeys, companyName: companies.name })
    .from(apiKeys)
    .leftJoin(companies, eq(apiKeys.companyId, companies.id))
    .orderBy(desc(apiKeys.createdAt))
    .limit(200);
  return rows.map(({ key, companyName }) => ({
    id: key.id,
    name: key.name,
    keyPrefix: key.keyPrefix,
    companyId: key.companyId,
    companyName,
    isActive: key.isActive,
    lastUsedAt: key.lastUsedAt,
    createdAt: key.createdAt,
  }));
}

/** Cria a chave e devolve o texto puro UMA única vez (não persiste). */
export async function createApiKey(input: {
  name: string;
  companyId: string | null;
}): Promise<{ plainKey: string; keyPrefix: string; id: string }> {
  const material = generateApiKeyMaterial();
  const [row] = await db
    .insert(apiKeys)
    .values({
      name: input.name,
      companyId: input.companyId ?? undefined,
      keyPrefix: material.keyPrefix,
      keyHash: material.keyHash,
      isActive: true,
    })
    .returning({ id: apiKeys.id });
  return { plainKey: material.plainKey, keyPrefix: material.keyPrefix, id: row!.id };
}

/** Revoga (soft): a chave para de autenticar imediatamente (auth.ts checa isActive). */
export async function revokeApiKey(id: string): Promise<boolean> {
  const [row] = await db
    .update(apiKeys)
    .set({ isActive: false })
    .where(eq(apiKeys.id, id))
    .returning({ id: apiKeys.id });
  return Boolean(row);
}
