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
import type { FormState } from "./actions";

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
      return { error: "E-mail ou senha inválidos." };
    }
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await startSession(user);
    redirect(sanitizeNext(fd.get("next")));
  } catch (err) {
    rethrowRedirect(err);
    return { error: errorMessage(err) };
  }
}

export async function logoutAction(): Promise<void> {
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

    await db.insert(users).values({
      name: input.name,
      email: input.email,
      passwordHash: hashPassword(input.password),
      role: input.role,
      companyId: input.company_id ?? null,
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
  }
  revalidatePath("/settings/users");
  redirect("/settings/users");
}
