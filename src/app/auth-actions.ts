"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { companies, users } from "@/db/schema";
import { getCurrentUser, requireRole } from "@/lib/current-user";
import { AppError } from "@/lib/errors";
import { hashPassword, verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, signSessionToken } from "@/lib/session-token";
import {
  changePasswordSchema,
  createUserSchema,
  loginSchema,
  updateProfileSchema,
} from "@/lib/validators";
import type { FormState } from "@/lib/form-state";
import {
  actorFromCurrentUser,
  auditBestEffort,
  auditCurrentUserAction,
  contextFromCurrentRequest,
} from "@/lib/audit/context";

/** Ator de auditoria a partir da linha do usuário (login ainda sem sessão lida). */
function userActor(u: { id: string; email: string; role: string }) {
  return { type: "user" as const, id: u.id, label: u.email, role: u.role };
}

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
  console.error("[auth-action] erro:", err);
  return "Erro inesperado. Tente novamente.";
}

function sanitizeNext(raw: unknown): string {
  const v = typeof raw === "string" ? raw : "";
  if (
    v.startsWith("/") &&
    !v.startsWith("//") &&
    !v.includes("://") &&
    v !== "/login" &&
    !v.startsWith("/login?")
  ) {
    return v;
  }
  return "/dashboard";
}

async function startSession(user: { id: string; email: string; name: string; role: string; companyId: string | null }) {
  const token = await signSessionToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    companyId: user.companyId,
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
    secure: process.env.AUTH_COOKIE_SECURE === "true",
  });
}

/* ------------------------------------------------------------------ login */

export async function loginAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const { email, password } = loginSchema.parse({
      email: fd.get("email"),
      password: fd.get("password"),
    });
    const rows = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email})`)
      .limit(1);
    const user = rows[0];
    // Mesma mensagem para e-mail inexistente e senha errada (nao vaza contas)
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      const ctx = await contextFromCurrentRequest("ui");
      await auditBestEffort({
        action: "auth.login_failed",
        actor: { type: "anonymous", id: null, label: email },
        companyId: user?.companyId ?? null,
        entityType: "user",
        summary: "Tentativa de login inválida.",
        detail: {
          email,
          reason: !user ? "user_not_found" : !user.isActive ? "inactive" : "bad_password",
        },
        source: "ui",
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
      });
      return { error: "E-mail ou senha inválidos." };
    }
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await startSession(user);
    const ctx = await contextFromCurrentRequest("ui");
    await auditBestEffort({
      action: "auth.login",
      actor: userActor(user),
      companyId: user.companyId,
      entityType: "user",
      entityId: user.id,
      summary: `Login realizado (${user.email}).`,
      detail: { email: user.email, role: user.role },
      source: "ui",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
    redirect(sanitizeNext(fd.get("next")));
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

export async function logoutAction(): Promise<void> {
  const me = await getCurrentUser().catch(() => null);
  if (me) {
    const ctx = await contextFromCurrentRequest("ui");
    await auditBestEffort({
      action: "auth.logout",
      actor: actorFromCurrentUser(me),
      companyId: me.companyId,
      entityType: "user",
      entityId: me.id,
      summary: `Logout (${me.email}).`,
      source: "ui",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    });
  }
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect("/login");
}

/* ----------------------------------------------------------------- perfil */

export async function updateProfileAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await getCurrentUser();
    if (!user) return { error: "Sessão inválida. Faça login novamente." };
    const { name } = updateProfileSchema.parse({ name: fd.get("name") });
    await db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, user.id));
    await auditCurrentUserAction(user, {
      action: "auth.profile_updated",
      companyId: user.companyId,
      entityType: "user",
      entityId: user.id,
      summary: "Nome do perfil atualizado.",
      before: { name: user.name },
      after: { name },
    });
    revalidatePath("/profile");
    revalidatePath("/", "layout");
    redirect("/profile?updated=1");
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

export async function changePasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await getCurrentUser();
    if (!user) return { error: "Sessão inválida. Faça login novamente." };
    const { current_password, new_password } = changePasswordSchema.parse({
      current_password: fd.get("current_password"),
      new_password: fd.get("new_password"),
      confirm_password: fd.get("confirm_password"),
    });
    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    const row = rows[0];
    if (!row || !verifyPassword(current_password, row.passwordHash)) {
      return { error: "A senha atual não confere." };
    }
    await db
      .update(users)
      .set({ passwordHash: hashPassword(new_password), updatedAt: new Date() })
      .where(eq(users.id, user.id));
    await auditCurrentUserAction(user, {
      action: "auth.password_changed",
      companyId: user.companyId,
      entityType: "user",
      entityId: user.id,
      summary: "Senha alterada pelo próprio usuário.",
    });
    revalidatePath("/profile");
    redirect("/profile?password=1");
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

/* ------------------------------------------------------- gestao de usuarios */

export async function createUserAction(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireRole(["admin"]);
    const input = createUserSchema.parse({
      name: fd.get("name"),
      email: fd.get("email"),
      password: fd.get("password"),
      role: fd.get("role"),
      company_id: fd.get("company_id") ?? undefined,
    });
    if (input.company_id) {
      const found = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.id, input.company_id))
        .limit(1);
      if (!found[0]) return { error: "Empresa selecionada não existe." };
    }
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = lower(${input.email})`)
      .limit(1);
    if (existing[0]) return { error: "Já existe um usuário com este e-mail." };

    const [createdUser] = await db
      .insert(users)
      .values({
        name: input.name,
        email: input.email,
        passwordHash: hashPassword(input.password),
        role: input.role,
        companyId: input.company_id ?? null,
      })
      .returning({ id: users.id });
    const admin = await getCurrentUser().catch(() => null);
    await auditCurrentUserAction(admin, {
      action: "users.created",
      companyId: input.company_id ?? null,
      entityType: "user",
      entityId: createdUser?.id ?? "",
      summary: `Usuário criado (${input.email}, ${input.role}).`,
      after: {
        name: input.name,
        email: input.email,
        role: input.role,
        company_id: input.company_id ?? null,
      },
    });
    revalidatePath("/settings/users");
    redirect("/settings/users?created=1");
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

export async function toggleUserActiveAction(fd: FormData): Promise<void> {
  const me = await requireRole(["admin"]).catch(() => null);
  const id = fd.get("user_id");
  if (!me || typeof id !== "string" || !id) redirect("/dashboard");
  if (id === me.id) redirect("/settings/users?error=Você não pode desativar a própria conta.");
  const rows = await db.select().from(users).where(and(eq(users.id, id))).limit(1);
  const target = rows[0];
  if (target) {
    await db
      .update(users)
      .set({ isActive: !target.isActive, updatedAt: new Date() })
      .where(eq(users.id, id));
    await auditCurrentUserAction(me, {
      action: "users.status_changed",
      companyId: target.companyId,
      entityType: "user",
      entityId: target.id,
      summary: `Usuário ${!target.isActive ? "ativado" : "desativado"} (${target.email}).`,
      before: { is_active: target.isActive },
      after: { is_active: !target.isActive },
      detail: { email: target.email },
    });
  }
  revalidatePath("/settings/users");
  redirect("/settings/users");
}

const USER_ROLES_SET = new Set(["admin", "operator", "viewer"]);

async function assertLastAdminProtected(targetId: string, nextRole: string) {
  const rows = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  const target = rows[0];
  if (!target || target.role !== "admin" || nextRole === "admin") return;
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  if (admins.length <= 1) {
    throw new AppError(422, "last_admin", "Este é o único administrador ativo; não pode ser rebaixado.");
  }
}

/** Edita nome/perfil/empresa de um usuario (form simples da lista). */
export async function updateUserAction(fd: FormData): Promise<void> {
  const me = await requireRole(["admin"]).catch(() => null);
  const id = fd.get("user_id");
  if (!me || typeof id !== "string" || !id) redirect("/dashboard");

  const name = String(fd.get("name") ?? "").trim();
  const role = String(fd.get("role") ?? "");
  const companyRaw = String(fd.get("company_id") ?? "");
  const companyId = companyRaw === "" ? null : companyRaw;

  const fail = (msg: string) => redirect(`/settings/users?error=${encodeURIComponent(msg)}`);
  if (name.length < 2) fail("Nome muito curto.");
  if (!USER_ROLES_SET.has(role)) fail("Perfil inválido.");
  if (id === me.id && role !== "admin") fail("Você não pode rebaixar a própria conta.");

  try {
    await assertLastAdminProtected(id, role);
    if (companyId) {
      const found = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!found[0]) fail("Empresa selecionada não existe.");
    }
    const [beforeUser] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    await db
      .update(users)
      .set({ name, role: role as "admin" | "operator" | "viewer", companyId, updatedAt: new Date() })
      .where(eq(users.id, id));
    if (beforeUser) {
      await auditCurrentUserAction(me, {
        action: "users.updated",
        companyId,
        entityType: "user",
        entityId: id,
        summary: `Usuário atualizado (${beforeUser.email}).`,
        before: { name: beforeUser.name, role: beforeUser.role, company_id: beforeUser.companyId },
        after: { name, role, company_id: companyId },
        detail: { email: beforeUser.email },
      });
    }
  } catch (err) {
    if (err instanceof AppError) fail(err.message);
    throw err;
  }
  revalidatePath("/settings/users");
  revalidatePath("/", "layout");
  redirect("/settings/users?updated=1");
}

/** Verifica (admin) se um e-mail de login ja esta em uso — validacao assincrona do wizard. */
export async function checkUserEmailAction(emailRaw: string): Promise<{ available: boolean }> {
  await requireRole(["admin"]);
  const email = (emailRaw ?? "").trim().toLowerCase();
  if (!email) return { available: false };
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  return { available: rows.length === 0 };
}

/** Redefine a senha de um usuario (admin). */
export async function resetUserPasswordAction(fd: FormData): Promise<void> {
  const me = await requireRole(["admin"]).catch(() => null);
  const id = fd.get("user_id");
  const password = String(fd.get("new_password") ?? "");
  if (!me || typeof id !== "string" || !id) redirect("/dashboard");
  if (password.length < 8) {
    redirect(`/settings/users?error=${encodeURIComponent("A nova senha precisa de ao menos 8 caracteres.")}`);
  }
  await db
    .update(users)
    .set({ passwordHash: hashPassword(password), updatedAt: new Date() })
    .where(eq(users.id, id));
  await auditCurrentUserAction(me, {
    action: "users.password_reset",
    entityType: "user",
    entityId: id,
    summary: "Senha redefinida por um administrador.",
  });
  revalidatePath("/settings/users");
  redirect("/settings/users?password=1");
}
