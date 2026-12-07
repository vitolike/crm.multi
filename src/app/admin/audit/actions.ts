"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/current-user";
import { auditCurrentUserAction } from "@/lib/audit/context";
import { purgeExpired, updateAuditSettings } from "@/lib/audit/store";
import { LOG_LEVELS } from "@/db/schema";

/**
 * Server actions da tela /admin/audit (somente admin — o middleware também
 * protege a rota; aqui refinamos com o papel atual e auditamos as ações).
 */

function fail(msg: string): never {
  redirect(`/admin/audit?tab=stats&error=${encodeURIComponent(msg)}`);
}

export async function updateAuditSettingsAction(fd: FormData): Promise<void> {
  const me = await requireRole(["admin"]).catch(() => null);
  if (!me) redirect("/dashboard");

  const companyRaw = String(fd.get("company_id") ?? "").trim();
  const companyId = me.companyId ?? (companyRaw === "" ? null : companyRaw);
  const minLevelRaw = String(fd.get("min_level") ?? "");
  const minLevel = (LOG_LEVELS as readonly string[]).includes(minLevelRaw)
    ? (minLevelRaw as (typeof LOG_LEVELS)[number])
    : null;
  const retentionAudit = Number(fd.get("retention_days_audit"));
  const retentionLogs = Number(fd.get("retention_days_logs"));

  if (!minLevel) fail("Nível mínimo inválido.");
  if (!Number.isInteger(retentionAudit) || retentionAudit < 30 || retentionAudit > 3650) {
    fail("Retenção de auditoria inválida (30–3650 dias).");
  }
  if (!Number.isInteger(retentionLogs) || retentionLogs < 7 || retentionLogs > 3650) {
    fail("Retenção de logs inválida (7–3650 dias).");
  }

  await updateAuditSettings(
    {
      company_id: companyId,
      enabled: fd.get("enabled") === "on",
      min_level: minLevel,
      retention_days_audit: retentionAudit,
      retention_days_logs: retentionLogs,
    },
    me.id,
  );
  await auditCurrentUserAction(me, {
    action: "audit.settings_updated",
    companyId,
    entityType: "audit_settings",
    summary: "Configurações de auditoria e logs atualizadas (tela).",
    detail: {
      enabled: fd.get("enabled") === "on",
      min_level: minLevel,
      retention_days_audit: retentionAudit,
      retention_days_logs: retentionLogs,
    },
  });

  revalidatePath("/admin/audit");
  redirect("/admin/audit?tab=stats&saved=1");
}

export async function purgeAuditAction(fd: FormData): Promise<void> {
  const me = await requireRole(["admin"]).catch(() => null);
  if (!me) redirect("/dashboard");
  if (fd.get("confirm") !== "on") fail("Confirme a exclusão marcando a caixa de confirmação.");

  const companyRaw = String(fd.get("company_id") ?? "").trim();
  const companyId = me.companyId ?? (companyRaw === "" ? null : companyRaw);
  const daysRaw = String(fd.get("older_than_days") ?? "").trim();
  let olderThanDays: number | undefined;
  if (daysRaw !== "") {
    const n = Number(daysRaw);
    if (!Number.isInteger(n) || n < 1 || n > 3650) fail("Dias inválidos (1–3650).");
    olderThanDays = n;
  }

  const result = await purgeExpired({
    company_id: companyId,
    older_than_days: olderThanDays,
    actor: { type: "user", id: me.id, label: me.email, role: me.role },
  });

  revalidatePath("/admin/audit");
  redirect(
    `/admin/audit?tab=stats&purged=${result.deletedAuditEvents}&purged_logs=${result.deletedAppLogs}`,
  );
}
