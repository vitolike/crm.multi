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
import {
  decryptedPoolConfig,
  deleteEmailSenderAccount,
  getEmailSenderAccount,
  importLegacyEmailConnections,
  saveEmailSenderAccount,
  setEmailSenderEnabled,
} from "@/lib/email/sender-pool";
import {
  isEmailPoolProviderId,
  validateSenderLimits,
  type EmailQuotaPeriod,
} from "@/lib/email/sender-pool-domain";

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

/* ------------------------------------------------ pool de envio de e-mail */


export interface EmailSenderActionInput {
  companyId: string;
  /** null/ausente = nova conta; id = editar a conta existente */
  accountId?: string | null;
  providerId: string;
  label: string;
  values: Record<string, string>;
  sendingEnabled: boolean;
  /** quantidade aceita no período; null = ilimitado */
  sendQuota: number | null;
  sendQuotaPeriod: EmailQuotaPeriod;
  /** teto na última hora; null = ilimitado */
  hourlyLimit: number | null;
  priority?: number;
  mode: "draft" | "test";
}

function poolErrorMessage(err: unknown): string {
  const message = err instanceof Error ? `${err.message} ${(err as { cause?: unknown }).cause ?? ""}` : String(err);
  if (/email_sender_accounts|email_send_events/.test(message) && /does not exist/i.test(message)) {
    return "Pool de e-mail ainda não migrado — rode `npm run db:migrate` (0016) e tente de novo.";
  }
  if (/uq_email_sender_accounts_company_label|duplicate key/i.test(message)) {
    return "Já existe uma conta do pool com esse nome nesta empresa. Use outro rótulo.";
  }
  return "Erro inesperado. Verifique os dados e tente novamente.";
}

export async function saveEmailSenderAction(
  input: EmailSenderActionInput,
): Promise<ProviderActionResult> {
  try {
    const user = await assertCompanyAccess(input.companyId);
    if (!isEmailPoolProviderId(input.providerId)) {
      return { ok: false, message: "Serviço de e-mail inválido (Resend, Amazon SES ou SMTP)." };
    }
    const label = input.label.trim();
    if (label.length < 2 || label.length > 80) {
      return { ok: false, message: "Dê um nome à conta (2–80 caracteres), ex.: “SMTP principal”." };
    }
    const limitsError = validateSenderLimits(input);
    if (limitsError) return { ok: false, message: limitsError };

    const existing = input.accountId
      ? await getEmailSenderAccount(input.companyId, input.accountId)
      : null;
    if (input.accountId && !existing) {
      return { ok: false, message: "Conta de envio não encontrada nesta empresa." };
    }

    // Segredo em branco na edição = manter o salvo (só se for o mesmo serviço).
    const provider = getProvider(input.providerId)!;
    const existingConfig =
      existing && existing.providerId === input.providerId ? decryptedPoolConfig(existing) : {};
    const config: Record<string, string> = {};
    for (const field of provider.fields) {
      const incoming = input.values[field.key]?.trim() ?? "";
      if (incoming) config[field.key] = incoming;
      else if (existingConfig[field.key]) config[field.key] = existingConfig[field.key];
    }
    const shapeError = validateShape(input.providerId, config);
    if (shapeError) return { ok: false, message: shapeError };

    const base = {
      id: input.accountId ?? null,
      companyId: input.companyId,
      providerId: input.providerId,
      label,
      config,
      sendingEnabled: input.sendingEnabled,
      sendQuota: input.sendQuota,
      sendQuotaPeriod: input.sendQuotaPeriod,
      hourlyLimit: input.hourlyLimit,
      priority: input.priority ?? existing?.priority ?? 100,
      createdBy: user.email,
    };

    if (input.mode === "draft") {
      const unchanged =
        existing?.status === "connected" &&
        existing.providerId === input.providerId &&
        JSON.stringify(Object.keys(existingConfig).sort().map((k) => [k, existingConfig[k] ?? ""])) ===
          JSON.stringify(Object.keys(config).sort().map((k) => [k, config[k] ?? ""]));
      const status = unchanged ? "connected" : "configuring";
      await saveEmailSenderAccount({ ...base, status });
      revalidatePath("/integrations");
      return {
        ok: true,
        status,
        message:
          status === "connected"
            ? `Conta “${label}” salva e ativa no pool.`
            : `Conta “${label}” salva como rascunho — teste a conexão para ela entrar no pool.`,
      };
    }

    const validation = await validateProviderCredentials(input.providerId, config);
    await saveEmailSenderAccount({
      ...base,
      status: validation.ok ? "connected" : "error",
      lastError: validation.ok ? null : validation.message,
      validated: validation.ok,
    });
    revalidatePath("/integrations");
    return {
      ok: validation.ok,
      status: validation.ok ? "connected" : "error",
      message: validation.ok
        ? `Conta “${label}” conectada e ${input.sendingEnabled ? "ativa" : "desativada"} no pool. ${validation.message}`
        : validation.message,
    };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[email-pool-action]", err);
    return { ok: false, message: poolErrorMessage(err) };
  }
}

export async function toggleEmailSenderAction(input: {
  companyId: string;
  accountId: string;
  enabled: boolean;
}): Promise<ProviderActionResult> {
  try {
    await assertCompanyAccess(input.companyId);
    await setEmailSenderEnabled(input.companyId, input.accountId, input.enabled);
    revalidatePath("/integrations");
    return {
      ok: true,
      message: input.enabled
        ? "Conta ativada no pool de envio."
        : "Conta desativada — ela sai da rotação, sem apagar a credencial.",
    };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[email-pool-toggle]", err);
    return { ok: false, message: poolErrorMessage(err) };
  }
}

export async function deleteEmailSenderAction(input: {
  companyId: string;
  accountId: string;
}): Promise<ProviderActionResult> {
  try {
    await assertCompanyAccess(input.companyId);
    await deleteEmailSenderAccount(input.companyId, input.accountId);
    revalidatePath("/integrations");
    return { ok: true, message: "Conta removida do pool de envio." };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[email-pool-delete]", err);
    return { ok: false, message: poolErrorMessage(err) };
  }
}

export async function importLegacyEmailSendersAction(input: {
  companyId: string;
}): Promise<ProviderActionResult> {
  try {
    const user = await assertCompanyAccess(input.companyId);
    const imported = await importLegacyEmailConnections(input.companyId, user.email);
    revalidatePath("/integrations");
    return {
      ok: true,
      message:
        imported > 0
          ? `${imported} conexão(ões) de e-mail importada(s) para o pool. Agora defina a cota e o limite por hora de cada uma.`
          : "Nada para importar: nenhuma conexão de e-mail nova no catálogo (ou já estão no pool).",
    };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, message: err.message };
    console.error("[email-pool-import]", err);
    return { ok: false, message: poolErrorMessage(err) };
  }
}
