import { and, count, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  appAuditLog,
  appVersions,
  applications,
  type ApplicationFields,
  type ApplicationRow,
} from "@/db/schema";
import { recordAudit } from "./audit/store";
import { requireRole, type CurrentUser } from "./current-user";
import { AppError, conflict, notFound, unprocessable } from "./errors";
import {
  diffSnapshots,
  isSameOriginRequest,
  isStaleUpdate,
  planRollback,
  snapshotOf,
  summarizeChanges,
  APP_FIELD_LABELS,
  type AppFieldChange,
} from "./admin-apps-domain";
import type {
  ApplicationCreateInput,
  ApplicationListQuery,
  ApplicationRollbackInput,
  ApplicationStatusInput,
  ApplicationUpdateInput,
} from "./validators";

/**
 * Serviço do módulo de edição de aplicações (admin).
 *
 * Toda mutação roda em UMA transação: atualiza a aplicação, grava o snapshot
 * em `app_versions` e os registros em `app_audit_log` — ou nada disso vale.
 * O controle de concorrência é otimista via `updated_at` (HTTP 409 quando a
 * tela salvou por cima de uma edição mais recente).
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertAppId(id: string): string {
  if (!UUID_RE.test(id)) throw notFound("Aplicação");
  return id;
}

function fieldsOf(row: ApplicationRow): ApplicationFields {
  return snapshotOf({
    name: row.name,
    description: row.description,
    version: row.version,
    status: row.status,
    iconUrl: row.iconUrl,
    settings: row.settings ?? {},
    metadata: row.metadata ?? {},
  });
}

export function applicationToApi(row: ApplicationRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    version: row.version,
    status: row.status,
    icon_url: row.iconUrl,
    settings: row.settings ?? {},
    metadata: row.metadata ?? {},
    updated_by: row.updatedBy,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export type ApplicationApi = ReturnType<typeof applicationToApi>;
export type ApplicationHistory = Awaited<ReturnType<typeof getApplicationHistory>>;

function snapshotToApi(snapshot: ApplicationFields) {
  const s = snapshotOf(snapshot);
  return {
    name: s.name,
    description: s.description,
    version: s.version,
    status: s.status,
    icon_url: s.iconUrl,
    settings: s.settings,
    metadata: s.metadata,
  };
}

/**
 * Guarda de todas as rotas do módulo: sessão válida + papel `admin`
 * (401 sem sessão, 403 para qualquer outro papel) e, nas mutações feitas
 * pelo navegador, Origin do mesmo host (proteção CSRF).
 */
export async function requireAdminApi(request: Request): Promise<CurrentUser> {
  const user = await requireRole(["admin"]);
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (!isSameOriginRequest(origin, host)) {
      throw new AppError(
        403,
        "forbidden",
        "Origem da requisição não confere com o host (proteção CSRF).",
      );
    }
  }
  return user;
}

/* ------------------------------------------------------------------ leitura */

export async function listApplications(query: ApplicationListQuery) {
  const conditions = [];
  if (query.q) {
    const pattern = `%${query.q}%`;
    conditions.push(or(ilike(applications.name, pattern), ilike(applications.description, pattern)));
  }
  if (query.status) conditions.push(eq(applications.status, query.status));
  const where = conditions.length ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ value: count() })
    .from(applications)
    .where(where);
  const total = totalRow?.value ?? 0;
  const offset = (query.page - 1) * query.limit;

  const rows = await db
    .select()
    .from(applications)
    .where(where)
    .orderBy(desc(applications.updatedAt))
    .limit(query.limit)
    .offset(offset);

  return {
    items: rows.map(applicationToApi),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getApplication(id: string): Promise<ApplicationRow> {
  assertAppId(id);
  const [row] = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  if (!row) throw notFound("Aplicação");
  return row;
}

export async function getApplicationHistory(id: string) {
  assertAppId(id);
  await getApplication(id);

  const versionRows = await db
    .select()
    .from(appVersions)
    .where(eq(appVersions.appId, id))
    .orderBy(appVersions.versionNumber);

  // Diff de cada versão contra a anterior (calculado da mais antiga p/ nova).
  const diffById = new Map<string, ReturnType<typeof serializeChange>[]>();
  let previous: ApplicationFields | null = null;
  for (const v of versionRows) {
    const snapshot = snapshotOf(v.snapshot);
    diffById.set(
      v.id,
      previous ? diffSnapshots(previous, snapshot).map(serializeChange) : [],
    );
    previous = snapshot;
  }

  const auditRows = await db
    .select()
    .from(appAuditLog)
    .where(eq(appAuditLog.appId, id))
    .orderBy(desc(appAuditLog.createdAt))
    .limit(500);

  return {
    app_id: id,
    versions: [...versionRows].reverse().map((v) => ({
      id: v.id,
      version_number: v.versionNumber,
      semver: v.semver,
      snapshot: snapshotToApi(v.snapshot),
      change_summary: v.changeSummary,
      source_version_id: v.sourceVersionId,
      created_by: v.createdBy,
      created_at: v.createdAt.toISOString(),
      diff_from_previous: diffById.get(v.id) ?? [],
    })),
    audit: auditRows.map((a) => ({
      id: a.id,
      app_id: a.appId,
      user_id: a.userId,
      action: a.action,
      field: a.field,
      field_label: a.field ? APP_FIELD_LABELS[a.field as keyof ApplicationFields] : null,
      old_value: a.oldValue ?? null,
      new_value: a.newValue ?? null,
      created_at: a.createdAt.toISOString(),
    })),
  };
}

function serializeChange(change: AppFieldChange) {
  return {
    field: change.field,
    field_label: APP_FIELD_LABELS[change.field],
    icon_url: change.field === "iconUrl" ? String(change.newValue ?? "") : undefined,
    old_value: change.oldValue,
    new_value: change.newValue,
  };
}

/* ------------------------------------------------------------------ escrita */

/** Aplica `next` sobre a linha (já bloqueada), versionando e auditando. */
async function applyApplicationChange(
  tx: Tx,
  args: {
    current: ApplicationRow;
    next: ApplicationFields;
    changes: AppFieldChange[];
    actor: CurrentUser;
    action: "updated" | "status_changed" | "rollback";
    changeSummary: string;
    sourceVersionId?: string | null;
  },
) {
  const { current, next, changes, actor, action, changeSummary, sourceVersionId } = args;

  const [updated] = await tx
    .update(applications)
    .set({
      name: next.name,
      description: next.description,
      version: next.version,
      status: next.status,
      iconUrl: next.iconUrl,
      settings: next.settings,
      metadata: next.metadata,
      updatedBy: actor.id,
      updatedAt: new Date(),
    })
    .where(eq(applications.id, current.id))
    .returning();
  if (!updated) throw notFound("Aplicação");

  const [maxRow] = await tx
    .select({ value: sql<number>`coalesce(max(${appVersions.versionNumber}), 0)` })
    .from(appVersions)
    .where(eq(appVersions.appId, current.id));
  const versionNumber = Number(maxRow?.value ?? 0) + 1;

  const [version] = await tx
    .insert(appVersions)
    .values({
      appId: current.id,
      versionNumber,
      semver: next.version,
      snapshot: next,
      changeSummary,
      sourceVersionId: sourceVersionId ?? null,
      createdBy: actor.email,
    })
    .returning();

  if (changes.length > 0) {
    await tx.insert(appAuditLog).values(
      changes.map((c) => ({
        appId: current.id,
        userId: actor.id,
        action,
        field: String(c.field),
        oldValue: c.oldValue,
        newValue: c.newValue,
      })),
    );
  }

  // Trilha unificada de auditoria na MESMA transação da mutação.
  await recordAudit(
    {
      action:
        action === "rollback"
          ? "apps.rollback"
          : action === "status_changed"
            ? "apps.status_changed"
            : "apps.updated",
      actor: { type: "user", id: actor.id, label: actor.email, role: actor.role },
      entityType: "application",
      entityId: current.id,
      summary: `${next.name}: ${changeSummary}`,
      before: fieldsOf(current) as unknown as Record<string, unknown>,
      after: next as unknown as Record<string, unknown>,
      detail: {
        version_number: versionNumber,
        fields: changes.map((c) => String(c.field)),
        source_version_id: sourceVersionId ?? null,
      },
      source: "ui",
    },
    tx,
  );

  return { updated, version };
}

async function assertNameAvailable(tx: Tx, name: string, exceptId: string | null) {
  const conditions = [sql`lower(${applications.name}) = lower(${name})`];
  if (exceptId) conditions.push(ne(applications.id, exceptId));
  const [clash] = await tx
    .select({ id: applications.id })
    .from(applications)
    .where(and(...conditions))
    .limit(1);
  if (clash) {
    throw conflict("Já existe uma aplicação com este nome.", { field: "name" });
  }
}

async function lockApplication(tx: Tx, id: string): Promise<ApplicationRow> {
  const [row] = await tx
    .select()
    .from(applications)
    .where(eq(applications.id, id))
    .for("update")
    .limit(1);
  if (!row) throw notFound("Aplicação");
  return row;
}

function assertNotStale(expected: string | undefined, current: ApplicationRow) {
  if (isStaleUpdate(expected, current.updatedAt)) {
    throw conflict(
      "Esta aplicação foi alterada por outro administrador. Recarregue a página e tente de novo.",
      { current_updated_at: current.updatedAt.toISOString() },
    );
  }
}

/**
 * Cadastro de nova aplicação: insere a linha, a versão 1 (snapshot inicial)
 * e o registro de auditoria `created` — tudo na mesma transação. Nome
 * duplicado (inclusive em corrida com o índice único) responde 409.
 */
export async function createApplication(input: ApplicationCreateInput, actor: CurrentUser) {
  return db.transaction(async (tx) => {
    const next = snapshotOf({
      name: input.name,
      description: input.description ?? null,
      version: input.version,
      status: input.status,
      iconUrl: input.icon_url ?? null,
      settings: input.settings ?? {},
      metadata: input.metadata ?? {},
    });
    await assertNameAvailable(tx, next.name, null);

    const [created] = await tx
      .insert(applications)
      .values({
        name: next.name,
        description: next.description,
        version: next.version,
        status: next.status,
        iconUrl: next.iconUrl,
        settings: next.settings,
        metadata: next.metadata,
        updatedBy: actor.id,
      })
      .returning();
    if (!created) throw new AppError(422, "unprocessable_entity", "Não foi possível criar a aplicação.");

    const [version] = await tx
      .insert(appVersions)
      .values({
        appId: created.id,
        versionNumber: 1,
        semver: next.version,
        snapshot: next,
        changeSummary: "Versão inicial",
        createdBy: actor.email,
      })
      .returning();

    await tx.insert(appAuditLog).values({
      appId: created.id,
      userId: actor.id,
      action: "created",
      field: null,
      oldValue: null,
      newValue: next,
    });

    await recordAudit(
      {
        action: "apps.created",
        actor: { type: "user", id: actor.id, label: actor.email, role: actor.role },
        entityType: "application",
        entityId: created.id,
        summary: `${next.name}: versão inicial criada.`,
        after: next as unknown as Record<string, unknown>,
        detail: { version_number: 1 },
        source: "ui",
      },
      tx,
    );

    return {
      application: applicationToApi(created),
      version: { id: version.id, version_number: version.versionNumber },
    };
  });
}

/** PUT — edição completa; sem alterações relevantes, devolve o estado atual. */
export async function updateApplication(id: string, input: ApplicationUpdateInput, actor: CurrentUser) {
  assertAppId(id);
  return db.transaction(async (tx) => {
    const current = await lockApplication(tx, id);
    assertNotStale(input.expected_updated_at, current);

    const next = snapshotOf({
      name: input.name,
      description: input.description ?? null,
      version: input.version,
      status: input.status,
      iconUrl: input.icon_url ?? null,
      settings: input.settings ?? {},
      metadata: input.metadata ?? {},
    });
    const changes = diffSnapshots(fieldsOf(current), next);
    if (changes.length === 0) {
      return { application: applicationToApi(current), changed: false as const, version: null };
    }
    await assertNameAvailable(tx, next.name, id);

    const { updated, version } = await applyApplicationChange(tx, {
      current,
      next,
      changes,
      actor,
      action: "updated",
      changeSummary: summarizeChanges(changes),
    });
    return {
      application: applicationToApi(updated),
      changed: true as const,
      version: { id: version.id, version_number: version.versionNumber },
    };
  });
}

/** PATCH status — ativa/desativa (ou rascunho) sem tocar nos demais campos. */
export async function updateApplicationStatus(
  id: string,
  input: ApplicationStatusInput,
  actor: CurrentUser,
) {
  assertAppId(id);
  return db.transaction(async (tx) => {
    const current = await lockApplication(tx, id);
    assertNotStale(input.expected_updated_at, current);

    const next = snapshotOf({ ...fieldsOf(current), status: input.status });
    const changes = diffSnapshots(fieldsOf(current), next);
    if (changes.length === 0) {
      return { application: applicationToApi(current), changed: false as const, version: null };
    }

    const { updated, version } = await applyApplicationChange(tx, {
      current,
      next,
      changes,
      actor,
      action: "status_changed",
      changeSummary: summarizeChanges(changes),
    });
    return {
      application: applicationToApi(updated),
      changed: true as const,
      version: { id: version.id, version_number: version.versionNumber },
    };
  });
}

/**
 * Rollback — restaura os campos de uma versão anterior gravando uma NOVA
 * versão (source_version_id aponta para a origem); o histórico nunca é
 * sobrescrito.
 */
export async function rollbackApplication(
  id: string,
  input: ApplicationRollbackInput,
  actor: CurrentUser,
) {
  assertAppId(id);
  return db.transaction(async (tx) => {
    const current = await lockApplication(tx, id);
    assertNotStale(input.expected_updated_at, current);

    const targetConditions = [eq(appVersions.appId, id)];
    if (input.version_id) targetConditions.push(eq(appVersions.id, input.version_id));
    if (input.version_number) {
      targetConditions.push(eq(appVersions.versionNumber, input.version_number));
    }
    const [target] = await tx
      .select()
      .from(appVersions)
      .where(and(...targetConditions))
      .limit(1);
    if (!target) throw notFound("Versão");

    const { next, changes } = planRollback(fieldsOf(current), target.snapshot);
    if (changes.length === 0) {
      throw unprocessable("A aplicação já está no estado desta versão — nada para reverter.");
    }
    await assertNameAvailable(tx, next.name, id);

    const { updated, version } = await applyApplicationChange(tx, {
      current,
      next,
      changes,
      actor,
      action: "rollback",
      changeSummary: `Rollback para a versão #${target.versionNumber}`,
      sourceVersionId: target.id,
    });
    return {
      application: applicationToApi(updated),
      changed: true as const,
      version: { id: version.id, version_number: version.versionNumber },
      rolled_back_from: { id: target.id, version_number: target.versionNumber },
    };
  });
}
