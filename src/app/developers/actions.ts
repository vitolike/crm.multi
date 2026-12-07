"use server";

import { revalidatePath } from "next/cache";
import { requireRole, type CurrentUser } from "@/lib/current-user";
import { createApiKey, revokeApiKey } from "@/lib/developer-keys";
import { AppError } from "@/lib/errors";

export interface ApiKeyActionResult {
  ok: boolean;
  message: string;
  /** presente SOMENTE na criação: copiar agora, não será exibido de novo */
  plainKey?: string;
  keyPrefix?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chaves de API são credenciais de integração: somente admin gerencia. */
async function assertAdmin(): Promise<CurrentUser> {
  return requireRole(["admin"]);
}

export async function createApiKeyAction(input: {
  name: string;
  companyId: string | null;
}): Promise<ApiKeyActionResult> {
  try {
    const user = await assertAdmin();
    const name = input.name.trim();
    if (!name || name.length > 100) {
      return { ok: false, message: "Informe um nome para a chave (até 100 caracteres) — ex.: \"Integração Zapier\"." };
    }
    let companyId: string | null = input.companyId;
    if (companyId !== null && !UUID_RE.test(companyId)) {
      return { ok: false, message: "Empresa inválida." };
    }
    // Admin restrito a uma empresa só pode gerar chave dessa empresa.
    if (user.companyId) {
      if (companyId !== null && companyId !== user.companyId) {
        return { ok: false, message: "Você só pode gerar chaves para a sua empresa." };
      }
      companyId = user.companyId;
    }
    const created = await createApiKey({ name, companyId });
    revalidatePath("/developers");
    return {
      ok: true,
      message: "Chave gerada. Copie e guarde agora — ela não será exibida de novo.",
      plainKey: created.plainKey,
      keyPrefix: created.keyPrefix,
    };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[developers:create-key]", err);
    return { ok: false, message: "Erro inesperado ao gerar a chave." };
  }
}

export async function revokeApiKeyAction(input: { id: string }): Promise<ApiKeyActionResult> {
  try {
    await assertAdmin();
    if (!UUID_RE.test(input.id)) return { ok: false, message: "Chave inválida." };
    const revoked = await revokeApiKey(input.id);
    revalidatePath("/developers");
    return revoked
      ? { ok: true, message: "Chave revogada — ela parou de funcionar imediatamente." }
      : { ok: false, message: "Chave não encontrada." };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[developers:revoke-key]", err);
    return { ok: false, message: "Erro inesperado ao revogar a chave." };
  }
}
