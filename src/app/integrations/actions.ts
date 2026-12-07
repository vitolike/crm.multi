"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/current-user";
import { AppError } from "@/lib/errors";
import {
  deleteConnection,
  getConnection,
  getDecryptedConfig,
  upsertConnection,
} from "@/lib/integrations/connections";
import { getProvider } from "@/lib/integrations/registry";
import { validateProviderCredentials } from "@/lib/integrations/validate";

export interface ProviderActionResult {
  ok: boolean;
  message: string;
  status?: "connected" | "error" | "configuring";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function assertCompanyAccess(companyId: string) {
  const user = await requireRole(["admin", "operator"]);
  if (!UUID_RE.test(companyId)) throw new AppError(422, "invalid_company", "Empresa inválida.");
  if (user.companyId && user.companyId !== companyId) {
    throw new AppError(403, "forbidden", "Você só pode configurar integrações da sua empresa.");
  }
  return user;
}

/**
 * Mescla os valores do wizard com a conexão já salva: segredo em branco
 * significa "manter o que está salvo" (nunca volta ao cliente).
 */
async function mergeConfig(
  companyId: string,
  providerId: string,
  values: Record<string, string>,
): Promise<Record<string, string>> {
  const provider = getProvider(providerId);
  if (!provider) throw new AppError(404, "unknown_provider", "Provedor desconhecido.");
  const merged: Record<string, string> = {};
  const existing = (await getDecryptedConfig(companyId, providerId)) ?? {};
  for (const field of provider.fields) {
    const incoming = values[field.key]?.trim() ?? "";
    if (incoming) merged[field.key] = incoming;
    else if (existing[field.key]) merged[field.key] = existing[field.key];
  }
  return merged;
}

function validateShape(providerId: string, config: Record<string, string>): string | null {
  const provider = getProvider(providerId)!;
  for (const field of provider.fields) {
    const value = config[field.key]?.trim() ?? "";
    if (field.required && !value) return `Preencha "${field.label}".`;
    if (value && field.type === "email" && !EMAIL_RE.test(value)) {
      return `"${field.label}" não é um e-mail válido.`;
    }
    if (value && field.key === "port" && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)) {
      return "Porta inválida (1–65535).";
    }
    if (providerId === "brevo" && value && field.key === "senderId" && value.length > 11) {
      return "O remetente SMS da Brevo tem no máximo 11 caracteres.";
    }
  }
  // regras cruzadas
  if (providerId === "smtp" && config.user && !config.pass) return "Informe a senha SMTP (ou limpe o usuário).";
  if (providerId === "twilio" && !config.fromNumber && !config.messagingServiceSid) {
    return "Informe um número remetente Twilio ou um Messaging Service SID.";
  }
  return null;
}

export async function saveProviderConnectionAction(input: {
  companyId: string;
  providerId: string;
  values: Record<string, string>;
  mode: "draft" | "test";
}): Promise<ProviderActionResult> {
  try {
    const user = await assertCompanyAccess(input.companyId);
    const provider = getProvider(input.providerId);
    if (!provider) throw new AppError(404, "unknown_provider", "Provedor desconhecido.");

    const config = await mergeConfig(input.companyId, input.providerId, input.values);
    const shapeError = validateShape(input.providerId, config);
    if (shapeError) return { ok: false, message: shapeError };

    if (input.mode === "draft") {
      const existing = await getConnection(input.companyId, input.providerId);
      const existingConfig = (await getDecryptedConfig(input.companyId, input.providerId)) ?? {};
      // Rascunho com config DIFERENTE da validada não pode seguir "connected"
      // (campanha real usaria credencial não provada) — volta a configuring.
      const unchanged =
        JSON.stringify(Object.keys(existingConfig).sort().map((k) => [k, existingConfig[k] ?? ""])) ===
        JSON.stringify(Object.keys(config).sort().map((k) => [k, config[k] ?? ""]));
      const status = existing?.status === "connected" && unchanged ? "connected" : "configuring";
      await upsertConnection({
        companyId: input.companyId,
        providerId: input.providerId,
        status,
        config,
        createdBy: user.email,
      });
      revalidatePath("/integrations");
      revalidatePath("/integrations/[provider]", "page");
      return {
        ok: true,
        status,
        message:
          status === "connected"
            ? "Rascunho salvo sem alterações — integração segue conectada."
            : unchanged
              ? "Rascunho salvo. A integração ficou “Em configuração”."
              : "Rascunho salvo. Como as credenciais mudaram, volte a “Em configuração” até testar de novo.",
      };
    }

    const validation = await validateProviderCredentials(input.providerId, config);
    await upsertConnection({
      companyId: input.companyId,
      providerId: input.providerId,
      status: validation.ok ? "connected" : "error",
      config,
      lastError: validation.ok ? null : validation.message,
      validated: validation.ok,
      createdBy: user.email,
    });
    revalidatePath("/integrations");
    revalidatePath("/integrations/[provider]", "page");
    return {
      ok: validation.ok,
      status: validation.ok ? "connected" : "error",
      message: validation.message,
    };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    const message = err instanceof Error ? err.message : "Erro inesperado.";
    if (/provider_connections/.test(message) && /does not exist/i.test(message)) {
      return { ok: false, message: "Tabela de conexões ausente — rode `npm run db:migrate` e tente de novo." };
    }
    console.error("[integrations-action]", err);
    return { ok: false, message: "Erro inesperado. Verifique os dados e tente novamente." };
  }
}

export async function disconnectProviderAction(input: {
  companyId: string;
  providerId: string;
}): Promise<ProviderActionResult> {
  try {
    await assertCompanyAccess(input.companyId);
    await deleteConnection(input.companyId, input.providerId);
    revalidatePath("/integrations");
    revalidatePath("/integrations/[provider]", "page");
    return { ok: true, message: `${getProvider(input.providerId)?.name ?? input.providerId} desconectado desta empresa.` };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[integrations-disconnect]", err);
    return { ok: false, message: "Erro inesperado ao desconectar." };
  }
}
