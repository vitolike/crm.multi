import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { KeyRound, ShieldCheck, UserRound } from "lucide-react";
import { db } from "@/db/client";
import { companies } from "@/db/schema";
import { ChangePasswordForm, ProfileNameForm } from "@/components/profile-forms";
import { DbErrorPanel } from "@/components/db-error";
import { getCurrentUser } from "@/lib/current-user";
import { formatDate, initials } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser().catch(() => null);
  if (!user) redirect("/login?next=/profile");

  let companyName: string | null = null;
  let memberSince: Date | null = null;
  let lastLogin: Date | null = null;
  try {
    const { users } = await import("@/db/schema");
    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    memberSince = rows[0]?.createdAt ?? null;
    lastLogin = rows[0]?.lastLoginAt ?? null;
    if (user.companyId) {
      const c = await db.select().from(companies).where(eq(companies.id, user.companyId)).limit(1);
      companyName = c[0]?.name ?? null;
    }
  } catch (err) {
    console.error("[profile]", err);
    return <DbErrorPanel />;
  }

  const notice = sp.updated
    ? "Nome atualizado."
    : sp.password
      ? "Senha alterada com sucesso."
      : null;

  const info: { label: string; value: string }[] = [
    { label: "E-mail de acesso", value: user.email },
    { label: "Perfil", value: ROLE_LABELS[user.role] },
    { label: "Empresa", value: companyName ?? "Todas as empresas" },
    { label: "Membro desde", value: formatDate(memberSince) },
    { label: "Último login", value: lastLogin ? formatDate(lastLogin) : "—" },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
            <UserRound className="h-5 w-5" aria-hidden />
          </span>
          Meu perfil
        </h1>
        <p className="mt-1 text-sm text-zinc-400">Dados da sua conta e segurança de acesso.</p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-300">{notice}</div>
      )}

      <section className="card-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-400 font-display text-lg font-bold text-zinc-950">
            {initials(user.name)}
          </span>
          <div>
            <h2 className="text-lg font-bold">{user.name}</h2>
            <p className="flex items-center gap-1.5 text-sm text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-amber-300" aria-hidden />
              {ROLE_LABELS[user.role]}
              {companyName ? ` · ${companyName}` : " · todas as empresas"}
            </p>
          </div>
        </div>
        <dl className="mt-6 grid gap-x-6 gap-y-4 border-t border-zinc-800 pt-5 sm:grid-cols-2">
          {info.map((f) => (
            <div key={f.label}>
              <dt className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{f.label}</dt>
              <dd className="mt-0.5 text-sm text-zinc-100">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="mb-4 text-base font-bold">Nome de exibição</h2>
        <ProfileNameForm name={user.name} />
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-base font-bold">
          <KeyRound className="h-4 w-4 text-amber-300" aria-hidden /> Alterar senha
        </h2>
        <ChangePasswordForm />
      </section>
    </div>
  );
}
