import { handleApiError, ok, readJson } from "@/lib/api-response";
import { auditBestEffort, contextFromRequest } from "@/lib/audit/context";
import { auditActorOf, auditScopeOf, requireAuditAdminApi } from "@/lib/audit/http";
import { auditSettingsToApi, getEffectiveSettings, updateAuditSettings } from "@/lib/audit/store";
import { auditSettingsSchema } from "@/lib/audit/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/audit/settings?company_id= — settings efetivos (empresa > plataforma). */
export async function GET(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const scope = auditScopeOf(user);
    const url = new URL(request.url);
    const requested = url.searchParams.get("company_id") ?? undefined;
    const companyId = scope ?? (requested && requested !== "" ? requested : undefined);
    const settings = await getEffectiveSettings(scope ?? companyId ?? null);
    return ok({
      ...auditSettingsToApi(settings as never),
      scope_company_id: scope ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PUT /api/admin/audit/settings — atualiza retenção/nível/habilitação (auditado). */
export async function PUT(request: Request) {
  try {
    const user = await requireAuditAdminApi(request);
    const ctx = contextFromRequest(request);
    const input = auditSettingsSchema.parse(await readJson(request));
    const scope = auditScopeOf(user);
    const saved = await updateAuditSettings(
      { ...input, company_id: scope ?? input.company_id ?? null },
      user.id,
    );
    await auditBestEffort({
      action: "audit.settings_updated",
      actor: auditActorOf(user),
      companyId: scope ?? input.company_id ?? null,
      entityType: "audit_settings",
      summary: "Configurações de auditoria e logs atualizadas.",
      detail: {
        enabled: input.enabled ?? null,
        min_level: input.min_level ?? null,
        retention_days_audit: input.retention_days_audit ?? null,
        retention_days_logs: input.retention_days_logs ?? null,
      },
      source: "api",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
    return ok(saved, 200, "Configurações salvas.");
  } catch (err) {
    return handleApiError(err);
  }
}
