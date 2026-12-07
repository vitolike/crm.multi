import { afterAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { appLogs, auditEvents, companies } from "@/db/schema";
import {
  getAuditStats,
  getEffectiveSettings,
  listAppLogs,
  listAuditEvents,
  purgeExpired,
  recordAudit,
  updateAuditSettings,
  verifyHashChain,
  writeAppLog,
} from "../store";

/**
 * Integração com PostgreSQL real — OPT-IN (nunca roda por padrão):
 *
 *   npm run db:migrate        # aplica a migration 0012 no DATABASE_URL alvo
 *   AUDIT_DB_TEST=1 npx vitest run src/lib/audit/__tests__/store.integration.test.ts
 *
 * Grava eventos/logs temporários, exercita a hash-chain, listagens, stats,
 * settings e expurgo, e remove as linhas criadas ao final.
 */
const RUN = process.env.AUDIT_DB_TEST === "1";

describe.skipIf(!RUN)("audit store (integração com banco real)", () => {
  const eventIds: string[] = [];
  const logIds: string[] = [];
  const companyIds: string[] = [];
  const actor = { type: "user" as const, id: "audit-test", label: "audit-test@example.invalid", role: "admin" };

  afterAll(async () => {
    if (eventIds.length) await db.delete(auditEvents).where(inArray(auditEvents.id, eventIds));
    if (logIds.length) await db.delete(appLogs).where(inArray(appLogs.id, logIds));
    if (companyIds.length) await db.delete(companies).where(inArray(companies.id, companyIds));
  });

  it("grava eventos encadeados, redigidos e verificáveis", { timeout: 30_000 }, async () => {
    const first = await recordAudit({
      action: "audit.test_created",
      actor,
      entityType: "audit_test",
      entityId: "t1",
      summary: "Smoke do módulo de auditoria (teste).",
      after: { status: "novo", password: "nao-deve-aparecer" },
      source: "script",
      requestId: "audit-test-req",
    });
    expect(first?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.after).toMatchObject({ password: "[REDACTED]" });
    if (first) eventIds.push(first.id);

    const second = await recordAudit({
      action: "audit.test_updated",
      actor,
      entityType: "audit_test",
      entityId: "t1",
      before: { status: "novo" },
      after: { status: "ganho" },
      source: "script",
      requestId: "audit-test-req",
    });
    expect(second?.prevHash).toBe(first?.hash);
    if (second) eventIds.push(second.id);

    const verification = await verifyHashChain({ limit: 50 });
    expect(verification.ok).toBe(true);
    expect(verification.checked).toBeGreaterThanOrEqual(2);
  });

  it("lista eventos por ação e persiste logs estruturados", { timeout: 30_000 }, async () => {
    const events = await listAuditEvents(
      { page: 1, limit: 10, action: "audit.test_created" } as never,
      undefined,
    );
    expect(events.items.some((e) => e.entity_id === "t1")).toBe(true);

    await writeAppLog({
      level: "warn",
      module: "audit-test",
      message: "smoke de log estruturado",
      meta: { token: "segredo", rota: "/teste" },
      requestId: "audit-test-req",
    });
    const logs = await listAppLogs({ page: 1, limit: 10, module: "audit-test" } as never, undefined);
    expect(logs.items.length).toBeGreaterThanOrEqual(1);
    expect(logs.items[0]?.meta.token).toBe("[REDACTED]");
    logs.items.forEach((l) => logIds.push(l.id));
  });

  it("stats, settings e expurgo funcionam", { timeout: 60_000 }, async () => {
    const stats = await getAuditStats({ days: 1 });
    expect(stats.totals.events).toBeGreaterThanOrEqual(2);

    const before = await getEffectiveSettings(null);
    await updateAuditSettings({ company_id: null, retention_days_logs: before.retentionDaysLogs }, null);
    const after = await getEffectiveSettings(null);
    expect(after.retentionDaysLogs).toBe(before.retentionDaysLogs);

    // Expurgo SEMPRE escopado à empresa temporária do teste (nunca global).
    const slug = `audit-test-${Date.now()}`;
    const [company] = await db
      .insert(companies)
      .values({ slug, name: "Empresa Teste Auditoria" })
      .returning({ id: companies.id });
    if (company) companyIds.push(company.id);

    const [oldLog] = await db
      .insert(appLogs)
      .values({
        level: "info",
        module: "audit-test",
        message: "log antigo para expurgo (teste)",
        companyId: company?.id ?? null,
        meta: {},
        createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      })
      .returning({ id: appLogs.id });
    if (oldLog) logIds.push(oldLog.id);

    const purge = await purgeExpired({
      company_id: company?.id ?? null,
      older_than_days: 1,
      actor,
    });
    expect(purge.deletedAppLogs).toBeGreaterThanOrEqual(1);
    if (purge.eventId) eventIds.push(purge.eventId);

    const [remaining] = await db.select({ id: appLogs.id }).from(appLogs).where(eq(appLogs.id, oldLog?.id ?? "")).limit(1);
    expect(remaining).toBeUndefined();
  });
});
