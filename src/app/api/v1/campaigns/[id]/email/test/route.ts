import { handleApiError, ok } from "@/lib/api-response";
import { readJson } from "@/lib/api-response";
import { getCampaign } from "@/lib/campaigns";
import { authenticateEmailAccess, sendCampaignTestEmail } from "@/lib/email/service";
import { emailTestSendSchema } from "@/lib/email/validators";
import { forbidden } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/campaigns/:id/email/test { to, document?, subject? }
 * Envia um e-mail de teste (HTML do documento salvo ou do rascunho recebido)
 * pelo provedor resolvido da empresa. Sem provedor conectado, o envio é
 * registrado como simulado (provider "simulado:email").
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const campaign = await getCampaign(id);
    const access = await authenticateEmailAccess(request, campaign);
    if (!access.canWrite) throw forbidden("Apenas admin/operator podem enviar e-mail de teste.");

    const input = emailTestSendSchema.parse(await readJson<unknown>(request));
    const result = await sendCampaignTestEmail(
      campaign,
      input.to,
      input.document ? { document: input.document, subject: input.subject } : undefined,
    );
    return ok(
      { to: input.to, ...result },
      result.ok ? 200 : 502,
      result.ok
        ? result.simulated
          ? "Teste registrado em modo simulado (nenhum provedor de e-mail conectado)."
          : "E-mail de teste enviado."
        : "Falha ao enviar o teste.",
    );
  } catch (err) {
    return handleApiError(err);
  }
}
