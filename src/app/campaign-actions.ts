"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { CampaignChannel } from "@/db/schema";
import { requireRole } from "@/lib/current-user";
import {
  cancelCampaign,
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  pauseCampaign,
  previewAudience,
  retryFailedCampaign,
  scheduleCampaign,
  sendCampaignNow,
  updateCampaign,
  type ProcessSummary,
} from "@/lib/campaigns";
import { AppError } from "@/lib/errors";
import { campaignCreateSchema, campaignPatchSchema } from "@/lib/validators";

export interface FormState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

function isRedirectError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "digest" in err &&
      String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT"),
  );
}

function formStateFromError(err: unknown): FormState {
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string; path?: (string | number)[] }[] }).issues;
    const fieldErrors: Record<string, string> = {};
    for (const issue of issues) {
      const field = issue.path?.[0] != null ? String(issue.path[0]) : "";
      if (field && !(field in fieldErrors)) fieldErrors[field] = issue.message;
    }
    return {
      error: issues.map((i) => i.message).join(" "),
      ...(Object.keys(fieldErrors).length ? { fieldErrors } : {}),
    };
  }
  return { error: errorMessage(err) };
}

const CHANNELS: CampaignChannel[] = ["whatsapp", "email", "sms", "telegram", "voice"];
const BATCH_LIMIT = 500;

function rethrowRedirect(err: unknown): never {
  if (
    err &&
    typeof err === "object" &&
    "digest" in err &&
    String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")
  ) {
    throw err;
  }
  throw err;
}

function errorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string }[] }).issues;
    return issues.map((i) => i.message).join(" ");
  }
  console.error("[campaign-action] erro:", err);
  return "Erro inesperado. Verifique os dados e tente novamente.";
}

function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  const s = typeof v === "string" ? v.trim() : null;
  return s ? s : undefined;
}

function revalidateCampaignPaths(id?: string) {
  revalidatePath("/campaigns");
  if (id) revalidatePath(`/campaigns/${id}`);
}

function summaryNotice(s: ProcessSummary): string {
  return `Lote processado: ${s.processed} entrega(s) — ${s.sent} enviada(s), ${s.simulated} simulada(s), ${s.failed} falha(s). Restam ${s.remaining} pendente(s). Status: ${s.status}.`;
}

function redirectDetail(id: string, key: "notice" | "error", value: string): never {
  redirect(`/campaigns/${id}?${key}=${encodeURIComponent(value)}`);
}

/* --------------------------------------------------------------------- form */

function campaignBodyFromForm(fd: FormData) {
  const channels = fd
    .getAll("channel")
    .filter((v): v is CampaignChannel => typeof v === "string" && CHANNELS.includes(v as CampaignChannel));

  const templates: Record<string, { subject?: string; body?: string }> = {};
  for (const ch of channels) {
    templates[ch] = {
      subject: str(fd, `tpl_${ch}_subject`),
      body: str(fd, `tpl_${ch}_body`),
    };
  }

  const scheduledRaw = str(fd, "scheduled_at");
  const scheduledAt = scheduledRaw ? new Date(scheduledRaw) : undefined;

  return {
    company_id: str(fd, "company_id"),
    niche_id: str(fd, "niche_id") ?? null,
    name: str(fd, "name"),
    description: str(fd, "description"),
    channels,
    templates,
    audience: {
      status: str(fd, "audience_status") ?? null,
      source: str(fd, "audience_source") ?? null,
      q: str(fd, "audience_q") ?? null,
      min_score: str(fd, "audience_min_score") ? Number(str(fd, "audience_min_score")) : null,
    },
    scheduled_at:
      scheduledAt && Number.isFinite(scheduledAt.getTime()) ? scheduledAt.toISOString() : scheduledRaw,
  };
}

/** Previa da audiencia (chamada pelo formulario client, com debounce). */
export async function previewAudienceAction(input: {
  company_id: string;
  niche_id?: string | null;
  audience: { status?: string | null; source?: string | null; q?: string | null; min_score?: number | null };
}) {
  await requireRole(["admin", "operator", "viewer"]);
  if (!input.company_id) return { total: 0, byChannel: { whatsapp: 0, email: 0, sms: 0, telegram: 0 }, sample: [] };
  return previewAudience({
    company_id: input.company_id,
    niche_id: input.niche_id ?? null,
    audience: {
      status: input.audience.status ?? null,
      source: input.audience.source ?? null,
      q: input.audience.q ?? null,
      min_score: input.audience.min_score ?? null,
    },
  });
}

/* --------------------------------------------------------------------- CRUD */

export async function createCampaignAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireRole(["admin", "operator"]);
    const created = await createCampaign(campaignCreateSchema.parse(campaignBodyFromForm(fd)), user.email);
    revalidateCampaignPaths();
    redirect(`/campaigns/${created.id}?notice=${encodeURIComponent("Campanha criada. Revise a previa e envie ou agende.")}`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function updateCampaignAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireRole(["admin", "operator"]);
    const id = str(fd, "campaign_id");
    if (!id) return { error: "Campanha nao identificada." };
    const patch = campaignPatchSchema.parse(campaignBodyFromForm(fd));
    if (user.companyId && patch.company_id && user.companyId !== patch.company_id) {
      return { error: "Voce so pode editar campanhas da sua empresa." };
    }
    await updateCampaign(id, patch);
    revalidateCampaignPaths(id);
    redirect(`/campaigns/${id}?notice=${encodeURIComponent("Campanha atualizada.")}`);
  } catch (err) {
    if (isRedirectError(err)) throw err;
    return formStateFromError(err);
  }
}

export async function deleteCampaignAction(fd: FormData): Promise<void> {
  const id = str(fd, "campaign_id");
  if (!id) redirect("/campaigns");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirectDetail(id, "error", "Sem permissao para excluir campanhas.");
  try {
    await deleteCampaign(id);
  } catch (err) {
    redirectDetail(id, "error", errorMessage(err));
  }
  revalidateCampaignPaths();
  redirect(`/campaigns?notice=${encodeURIComponent("Campanha excluida.")}`);
}

export async function duplicateCampaignAction(fd: FormData): Promise<void> {
  const id = str(fd, "campaign_id");
  if (!id) redirect("/campaigns");
  try {
    const user = await requireRole(["admin", "operator"]);
    const copy = await duplicateCampaign(id, user.email);
    revalidateCampaignPaths();
    redirect(`/campaigns/${copy.id}?notice=${encodeURIComponent("Copia criada como rascunho.")}`);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    redirectDetail(id, "error", errorMessage(err));
  }
}

/* ------------------------------------------------------------------- envio */

type PlainAction = (fn: (id: string) => Promise<string>) => (fd: FormData) => Promise<void>;

const plain: PlainAction = (fn) => async (fd: FormData) => {
  const id = str(fd, "campaign_id");
  if (!id) redirect("/campaigns");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirectDetail(id, "error", "Sem permissao para esta acao.");
  try {
    const notice = await fn(id);
    revalidateCampaignPaths(id);
    redirectDetail(id, "notice", notice);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    redirectDetail(id, "error", errorMessage(err));
  }
};

export const sendCampaignNowAction = plain(async (id) => summaryNotice(await sendCampaignNow(id, BATCH_LIMIT)));
export const resumeCampaignAction = plain(async (id) => summaryNotice(await sendCampaignNow(id, BATCH_LIMIT)));
export const retryFailedCampaignAction = plain(async (id) =>
  summaryNotice(await retryFailedCampaign(id, BATCH_LIMIT)),
);
export const pauseCampaignAction = plain(async (id) => {
  await pauseCampaign(id);
  return "Envio pausado. As entregas pendentes ficam na fila; retome quando quiser.";
});
export const cancelCampaignAction = plain(async (id) => {
  await cancelCampaign(id);
  return "Campanha cancelada. Entregas pendentes foram ignoradas.";
});

export async function scheduleCampaignAction(fd: FormData): Promise<void> {
  const id = str(fd, "campaign_id");
  const raw = str(fd, "scheduled_at");
  if (!id) redirect("/campaigns");
  const guard = await requireRole(["admin", "operator"]).catch(() => null);
  if (!guard) redirectDetail(id, "error", "Sem permissao para agendar campanhas.");
  const when = raw ? new Date(raw) : null;
  if (!when || !Number.isFinite(when.getTime())) {
    redirectDetail(id, "error", "Escolha uma data/hora valida para agendar.");
  }
  try {
    await scheduleCampaign(id, when);
    revalidateCampaignPaths(id);
    redirectDetail(
      id,
      "notice",
      `Agendada para ${when.toLocaleString("pt-BR")}. O envio roda quando o dispatch processar (cron ou botao Continuar envio).`,
    );
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    redirectDetail(id, "error", errorMessage(err));
  }
}
