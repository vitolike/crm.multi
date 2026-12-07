import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { appAuditLog, applications, appVersions, users, type ApplicationFields } from "@/db/schema";
import {
  createApplication,
  getApplicationHistory,
  rollbackApplication,
  updateApplication,
} from "../admin-apps";
import type { CurrentUser } from "../current-user";

/**
 * Integração com PostgreSQL real — OPT-IN (nunca roda por padrão):
 *
 *   npm run db:migrate        # aplica a migration 0007 no DATABASE_URL alvo
 *   ADMIN_APPS_DB_TEST=1 npx vitest run src/lib/__tests__/admin-apps-db.integration.test.ts
 *
 * Cria um usuário admin e uma aplicação temporários, exercita edição com
 * auditoria/versão, conflito 409 e rollback, e apaga tudo ao final.
 */
const RUN = process.env.ADMIN_APPS_DB_TEST === "1";

describe.skipIf(!RUN)("admin-apps (integração com banco real)", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  let actor: CurrentUser;
  let appId: string;
  let createdAppId: string | null = null;
  let v1Id: string;
  let createdAtIso: string;

  const initial: ApplicationFields = {
    name: `App Teste ${suffix}`,
    description: "Aplicação temporária do teste de integração",
    version: "1.0.0",
    status: "draft",
    iconUrl: null,
    settings: { feature: true },
    metadata: {},
  };

  beforeAll(async () => {
    // Banco remoto pode ter latência alta: timeouts folgados só neste arquivo.
    const [user] = await db
      .insert(users)
      .values({
        name: "Admin Apps Test",
        email: `admin-apps-${suffix}@example.invalid`,
        passwordHash: "test-only",
        role: "admin",
      })
      .returning();
    actor = { id: user.id, name: user.name, email: user.email, role: user.role, companyId: null };

    const [app] = await db
      .insert(applications)
      .values({
        name: initial.name,
        description: initial.description,
        version: initial.version,
        status: initial.status,
        iconUrl: null,
        settings: initial.settings,
        metadata: initial.metadata,
        updatedBy: user.id,
      })
      .returning();
    appId = app.id;
    createdAtIso = app.updatedAt.toISOString();

    const [v1] = await db
      .insert(appVersions)
      .values({
        appId,
        versionNumber: 1,
        semver: initial.version,
        snapshot: initial,
        changeSummary: "Versão inicial (teste)",
        createdBy: "test",
      })
      .returning();
    v1Id = v1.id;

    await db.insert(appAuditLog).values({
      appId,
      userId: user.id,
      action: "created",
      field: null,
      oldValue: null,
      newValue: initial,
    });
  }, 30_000);

  afterAll(async () => {
    if (createdAppId) await db.delete(applications).where(eq(applications.id, createdAppId));
    if (appId) await db.delete(applications).where(eq(applications.id, appId));
    if (actor?.id) await db.delete(users).where(eq(users.id, actor.id));
  }, 30_000);

  it("edita gravando nova versão + auditoria na mesma transação", async () => {
    const result = await updateApplication(
      appId,
      {
        name: `App Teste Editada ${suffix}`,
        description: initial.description,
        version: "1.1.0",
        status: "active",
        icon_url: null,
        settings: { feature: true },
        metadata: {},
        expected_updated_at: createdAtIso,
      },
      actor,
    );
    expect(result.changed).toBe(true);
    expect(result.version?.version_number).toBe(2);

    const history = await getApplicationHistory(appId);
    expect(history.versions).toHaveLength(2);
    expect(history.versions[0].version_number).toBe(2);
    expect(history.versions[0].diff_from_previous.map((d) => d.field)).toEqual(
      expect.arrayContaining(["name", "version", "status"]),
    );
    const actions = history.audit.map((a) => a.action);
    expect(actions).toContain("updated");
    expect(actions).toContain("created");
  }, 30_000);

  it("rejeita salvamento com updated_at stale (409)", async () => {
    await expect(
      updateApplication(
        appId,
        {
          name: `App Teste Editada ${suffix}`,
          description: "outra",
          version: "1.1.0",
          status: "active",
          icon_url: null,
          settings: {},
          metadata: {},
          expected_updated_at: createdAtIso, // anterior à edição acima
        },
        actor,
      ),
    ).rejects.toMatchObject({ status: 409 });
  }, 30_000);

  it("rollback cria nova versão a partir do snapshot-alvo", async () => {
    const current = await getApplicationHistory(appId);
    expect(current.versions).toHaveLength(2);

    const result = await rollbackApplication(appId, { version_id: v1Id }, actor);
    expect(result.changed).toBe(true);
    expect(result.version?.version_number).toBe(3);
    expect(result.application.name).toBe(initial.name);
    expect(result.application.version).toBe("1.0.0");

    const history = await getApplicationHistory(appId);
    expect(history.versions).toHaveLength(3);
    expect(history.versions[0].source_version_id).toBe(v1Id);
    expect(history.audit.map((a) => a.action)).toContain("rollback");
  }, 30_000);

  it("createApplication cadastra com versão 1 e auditoria de cadastro", async () => {
    const result = await createApplication(
      {
        name: `App Criada ${suffix}`,
        description: "Criada pelo teste de integração",
        version: "0.1.0",
        status: "draft",
        icon_url: null,
        settings: { origem: "teste" },
        metadata: {},
      },
      actor,
    );
    createdAppId = result.application.id;
    expect(result.version?.version_number).toBe(1);
    expect(result.application.name).toBe(`App Criada ${suffix}`);

    const history = await getApplicationHistory(createdAppId);
    expect(history.versions).toHaveLength(1);
    expect(history.versions[0].change_summary).toBe("Versão inicial");
    expect(history.versions[0].diff_from_previous).toEqual([]);
    expect(history.audit).toHaveLength(1);
    expect(history.audit[0].action).toBe("created");
    expect(history.audit[0].user_id).toBe(actor.id);
  }, 30_000);
});
