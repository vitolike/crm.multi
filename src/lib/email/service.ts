import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { campaigns, type Campaign, type CampaignChannel } from "@/db/schema";
import { assertCompanyScope, authenticate, type AuthContext } from "@/lib/auth";
import { campaignEmailSettings, getCampaign } from "@/lib/campaigns";
import { sendCampaignMessage } from "@/lib/campaign-providers";
import { getCurrentUser } from "@/lib/current-user";
import { conflict, forbidden, unauthorized, unprocessable } from "@/lib/errors";
import { resolveSenders } from "@/lib/integrations/connections";
import { compileEmailHtml, compileEmailText } from "./compile";
import { documentFromPlainText, emptyEmailDocument, type EmailDocument } from "./blocks";
import type { UpdateCampaignEmailInput } from "./validators";

/**
 * Serviço do editor de e-mail das campanhas: persiste documento (blocos) +
 * HTML compilado + texto puro em templates.email e a config de envio
 * (provedor/From/reply-to) em settings.email. Só campanhas editáveis
 * (rascunho/agendada, ainda não enfileiradas) podem ser alteradas.
 */

export function editableEmailError(campaign: Campaign): string | null {
  if (campaign.enqueuedAt || (campaign.status !== "draft" && campaign.status !== "scheduled")) {
    return "Esta campanha já entrou em envio e não pode ser editada. Duplique-a para criar uma nova versão.";
  }
  // Sem canal de e-mail ainda? Salvar no editor adiciona o canal "email".
  return null;
}

/** Documento atual da campanha (blocos salvos ou derivado do texto legado). */
export function campaignEmailDocument(campaign: Campaign): EmailDocument {
  const tpl = campaign.templates?.email;
  if (tpl?.blocks && Array.isArray(tpl.blocks.blocks) && tpl.blocks.blocks.length > 0) {
    return tpl.blocks;
  }
  if (tpl?.body?.trim()) return documentFromPlainText(tpl.body);
  return emptyEmailDocument();
}

export async function updateCampaignEmail(id: string, input: UpdateCampaignEmailInput): Promise<Campaign> {
  const campaign = await getCampaign(id);
  const err = editableEmailError(campaign);
  if (err) throw conflict(err);

  const html = compileEmailHtml(input.document, { title: input.subject });
  const text = compileEmailText(input.document);
  if (!text) throw unprocessable("O e-mail precisa de algum conteúdo de texto (título, texto ou botão).");

  const templates = {
    ...(campaign.templates ?? {}),
    email: {
      subject: input.subject,
      body: text.slice(0, 10000),
      html,
      blocks: input.document,
      preheader: input.preheader?.trim() || null,
    },
  };
  const settings = {
    ...((campaign.settings ?? {}) as Record<string, unknown>),
    email: {
      provider: input.provider ?? null,
      from_email: input.from_email ?? null,
      from_name: input.from_name ?? null,
      reply_to: input.reply_to ?? null,
    },
  };

  const [row] = await db
    .update(campaigns)
    .set({ templates, settings, channels: ensureEmailChannel(campaign), updatedAt: new Date() })
    .where(eq(campaigns.id, campaign.id))
    .returning();
  return row;
}

function ensureEmailChannel(campaign: Campaign): CampaignChannel[] {
  const channels = campaign.channels ?? [];
  return channels.includes("email") ? channels : [...channels, "email"];
}

export interface TestSendResult {
  ok: boolean;
  simulated: boolean;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
}

/**
 * Envia um e-mail de teste com o HTML atual (salvo ou o documento recebido),
 * usando o provedor resolvido da empresa (conexão > .env > simulado).
 */
export async function sendCampaignTestEmail(
  campaign: Campaign,
  to: string,
  draft?: { document: EmailDocument; subject?: string },
): Promise<TestSendResult> {
  const settings = campaignEmailSettings(campaign);
  const tpl = campaign.templates?.email;
  const document = draft?.document ?? campaignEmailDocument(campaign);
  const subject = (draft?.subject?.trim() || tpl?.subject || campaign.name || "(sem assunto)").trim();
  const html = draft?.document ? compileEmailHtml(document, { title: subject }) : (tpl?.html ?? compileEmailHtml(document, { title: subject }));
  const text = compileEmailText(document) || tpl?.body || "";

  const senders = await resolveSenders(campaign.companyId).catch(() => []);
  const emailSenders = senders.filter((s) => s.channel === "email");
  const ordered = settings.provider
    ? [...emailSenders.filter((s) => s.providerId === settings.provider), ...emailSenders.filter((s) => s.providerId !== settings.provider)]
    : emailSenders;
  const chosen = ordered[0] ?? null;
  const sender =
    chosen && (settings.from_email || settings.from_name)
      ? {
          ...chosen,
          config: {
            ...chosen.config,
            ...(settings.from_email ? { fromEmail: settings.from_email } : {}),
            ...(settings.from_name ? { fromName: settings.from_name } : {}),
          },
        }
      : chosen;

  const result = await sendCampaignMessage(
    {
      channel: "email",
      recipient: to,
      subject: `[Teste] ${subject}`,
      body: text,
      html,
      replyTo: settings.reply_to,
    },
    sender,
  );
  return {
    ok: result.ok,
    simulated: Boolean(result.simulated),
    provider: result.provider,
    providerMessageId: result.providerMessageId,
    error: result.error,
  };
}

/* -------------------------------------------------------------------- auth */

/**
 * Aceita API Key (integrações) OU sessão do painel (editor no navegador).
 * Com campaignId, garante o escopo de empresa. Roles de sessão: admin/operator
 * (viewer só lê — rotas de escrita devem checar `canWrite` no retorno).
 */
export async function authenticateEmailAccess(
  request: Request,
  campaign?: Campaign,
): Promise<{ via: "api-key" | "session"; auth: AuthContext | null; canWrite: boolean }> {
  try {
    const auth = await authenticate(request);
    assertCompanyScope(auth, campaign?.companyId);
    return { via: "api-key", auth, canWrite: true };
  } catch {
    const user = await getCurrentUser();
    if (!user) throw unauthorized("Sessão inválida ou chave de API ausente.");
    if (campaign?.companyId && user.companyId && user.companyId !== campaign.companyId) {
      throw forbidden("Esta campanha pertence a outra empresa.");
    }
    return { via: "session", auth: null, canWrite: user.role === "admin" || user.role === "operator" };
  }
}
