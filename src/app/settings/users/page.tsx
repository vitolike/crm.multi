import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { Ban, CheckCircle2, KeyRound, Pencil, ShieldCheck, UserCog } from "lucide-react";
import { resetUserPasswordAction, toggleUserActiveAction, updateUserAction } from "@/app/auth-actions";
import { DbErrorPanel } from "@/components/db-error";
import { UserCreateForm } from "@/components/user-form";
import { db } from "@/db/client";
import { companies, users } from "@/db/schema";
import { getCurrentUser } from "@/lib/current-user";
import { formatDate, initials } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const me = await getCurrentUser().catch(() => null);
  if (!me) redirect("/login?next=/settings/users");
  if (me.role !== "admin") redirect("/dashboard");

  let rows, companyRows;
  try {
    [rows, companyRows] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(companies).orderBy(companies.name),
    ]);
  } catch (err) {
    console.error("[settings/users]", err);
    return <DbErrorPanel />;
  }

  const companyName = new Map(companyRows.map((c) => [c.id, c.name]));
  const notice = sp.created
    ? "Usuário criado."
    : sp.updated
      ? "Usuário atualizado."
      : sp.password
        ? "Senha redefinida."
        : null;
  const errorParam = typeof sp.error === "string" ? sp.error : null;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <UserCog className="h-4 w-4" aria-hidden />
          </span>
          Usuários
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Quem pode acessar o painel, com qual perfil e qual empresa enxerga.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-300">{notice}</div>
      )}
      {errorParam && (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{errorParam}</div>
      )}

      <section className="card-panel p-5 sm:p-6">
        <h2 className="mb-4 text-base font-bold">Novo usuário</h2>
        <UserCreateForm companies={companyRows} />
      </section>

      <section className="card-panel overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-zinc-800 bg-[#070d18] text-left text-xs tracking-wide text-zinc-400 uppercase">
                <th className="px-4 py-3 font-semibold">Usuário</th>
                <th className="px-4 py-3 font-semibold">Perfil</th>
                <th className="px-4 py-3 font-semibold">Empresa</th>
                <th className="px-4 py-3 font-semibold">Último login</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {rows.map((u) => (
                <tr key={u.id} className="hover:bg-zinc-800/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-xs font-bold text-blue-200">
                        {initials(u.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-50">
                          {u.name}
                          {u.id === me.id && (
                            <span className="ml-2 rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-blue-200">você</span>
                          )}
                        </p>
                        <p className="truncate text-xs text-zinc-400">{u.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200">
                      <ShieldCheck className="h-3.5 w-3.5 text-blue-300" aria-hidden />
                      {ROLE_LABELS[u.role]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{u.companyId ? (companyName.get(u.companyId) ?? "—") : "Todas"}</td>
                  <td className="px-4 py-3 text-zinc-400">{u.lastLoginAt ? formatDate(u.lastLoginAt) : "nunca"}</td>
                  <td className="px-4 py-3">
                    {u.isActive ? (
                      <span className="rounded-full bg-sky-400/15 px-2.5 py-1 text-xs font-medium text-sky-300">ativo</span>
                    ) : (
                      <span className="rounded-full bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-400">desativado</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.id === me.id ? (
                      <span className="text-xs text-zinc-500">—</span>
                    ) : (
                      <div className="flex flex-col items-end gap-2">
                        <form action={toggleUserActiveAction}>
                          <input type="hidden" name="user_id" value={u.id} />
                          <button
                            type="submit"
                            className={u.isActive ? "btn-ghost-native !min-h-9 !px-3 text-red-300" : "btn-primary-native !min-h-9 !px-3"}
                          >
                            {u.isActive ? (
                              <><Ban className="h-4 w-4" aria-hidden /> Desativar</>
                            ) : (
                              <><CheckCircle2 className="h-4 w-4" aria-hidden /> Ativar</>
                            )}
                          </button>
                        </form>
                        <details className="w-64">
                          <summary className="btn-ghost-native !min-h-9 cursor-pointer !px-3">
                            <Pencil className="h-4 w-4 text-blue-300" aria-hidden /> Editar
                          </summary>
                          <div className="mt-2 space-y-3 rounded-xl border border-zinc-800 bg-white/[0.03] p-3">
                            <form action={updateUserAction} className="space-y-2">
                              <input type="hidden" name="user_id" value={u.id} />
                              <input name="name" defaultValue={u.name} required className="field-input !min-h-9" aria-label="Nome" />
                              <select name="role" defaultValue={u.role} className="field-input !min-h-9" aria-label="Perfil">
                                <option value="admin">Administrador</option>
                                <option value="operator">Operador</option>
                                <option value="viewer">Visualizador</option>
                              </select>
                              <select name="company_id" defaultValue={u.companyId ?? ""} className="field-input !min-h-9" aria-label="Empresa">
                                <option value="">Todas as empresas</option>
                                {companyRows.map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </select>
                              <button type="submit" className="btn-primary-native !min-h-9 w-full !px-3">Salvar</button>
                            </form>
                            <form action={resetUserPasswordAction} className="space-y-2 border-t border-zinc-800 pt-3">
                              <input type="hidden" name="user_id" value={u.id} />
                              <input
                                name="new_password"
                                type="password"
                                required
                                minLength={8}
                                placeholder="Nova senha (mín. 8)"
                                className="field-input !min-h-9"
                                aria-label="Nova senha"
                                autoComplete="new-password"
                              />
                              <button type="submit" className="btn-ghost-native !min-h-9 w-full !px-3">
                                <KeyRound className="h-4 w-4 text-blue-300" aria-hidden /> Redefinir senha
                              </button>
                            </form>
                          </div>
                        </details>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
