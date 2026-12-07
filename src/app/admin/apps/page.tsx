import Link from "next/link";
import { redirect } from "next/navigation";
import { AppWindow, ChevronLeft, ChevronRight, History, Pencil, Plus, Search } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { StatusChip } from "@/components/admin-app-form";
import { ApplicationStatusToggle } from "@/components/admin-app-status-toggle";
import { getCurrentUser } from "@/lib/current-user";
import { listApplications } from "@/lib/admin-apps";
import { APP_STATUS_LABELS } from "@/lib/admin-apps-domain";
import { formatDate, initials } from "@/lib/format";
import { applicationListQuerySchema } from "@/lib/validators";
import type { AppStatus } from "@/db/schema";

export const dynamic = "force-dynamic";

/** Listagem admin de aplicações editáveis (somente papel `admin`). */
export default async function AdminAppsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getCurrentUser().catch(() => null);
  if (!me) redirect("/login?next=/admin/apps");
  if (me.role !== "admin") redirect("/dashboard");

  const sp = await searchParams;
  const parsed = applicationListQuerySchema.safeParse({
    q: typeof sp.q === "string" && sp.q ? sp.q : undefined,
    status: typeof sp.status === "string" && sp.status ? sp.status : undefined,
    page: typeof sp.page === "string" ? Number(sp.page) : 1,
    limit: typeof sp.limit === "string" ? Number(sp.limit) : 25,
  });
  const query = parsed.success ? parsed.data : { q: undefined, status: undefined, page: 1, limit: 25 };

  let result;
  try {
    result = await listApplications(query);
  } catch (err) {
    console.error("[admin/apps]", err);
    return <DbErrorPanel />;
  }
  const { items, pagination } = result;

  const pageLink = (page: number) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.status) params.set("status", query.status);
    params.set("page", String(page));
    params.set("limit", String(query.limit));
    return `/admin/apps?${params.toString()}`;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <AppWindow className="h-4 w-4" aria-hidden />
            </span>
            Aplicações
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Cadastro editável das aplicações do sistema — somente administradores. Toda edição gera
            uma nova versão no histórico e um registro de auditoria.
          </p>
        </div>
        <Link href="/admin/apps/nova" className="btn-primary-native !min-h-10 !px-4 text-sm">
          <Plus className="h-4 w-4" aria-hidden /> Nova aplicação
        </Link>
      </div>

      <form method="get" className="card-panel flex flex-wrap items-end gap-3 p-4" aria-label="Buscar e filtrar aplicações">
        <div className="min-w-56 flex-1">
          <label className="field-label" htmlFor="apps-q">Buscar</label>
          <input
            id="apps-q"
            name="q"
            className="field-input !min-h-10"
            placeholder="Nome ou descrição…"
            defaultValue={query.q ?? ""}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="apps-status">Status</label>
          <select id="apps-status" name="status" className="field-input !min-h-10" defaultValue={query.status ?? ""}>
            <option value="">Todos</option>
            {(Object.keys(APP_STATUS_LABELS) as AppStatus[]).map((s) => (
              <option key={s} value={s}>{APP_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <input type="hidden" name="page" value="1" />
        <button type="submit" className="btn-primary-native !min-h-10 !px-4 text-sm">
          <Search className="h-4 w-4" aria-hidden /> Buscar
        </button>
        {(query.q || query.status) && (
          <Link href="/admin/apps" className="btn-ghost-native !min-h-10 !px-4 text-sm">
            Limpar filtros
          </Link>
        )}
      </form>

      <section className="card-panel overflow-hidden" aria-label="Aplicações cadastradas">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-zinc-800 bg-[#070d18] text-left text-xs tracking-wide text-zinc-400 uppercase">
                <th className="px-4 py-3 font-semibold">Aplicação</th>
                <th className="px-4 py-3 font-semibold">Versão</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Última atualização</th>
                <th className="px-4 py-3 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {items.map((app) => (
                <tr key={app.id} className="hover:bg-zinc-800/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {app.icon_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={app.icon_url} alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
                      ) : (
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-xs font-bold text-blue-200" aria-hidden>
                          {initials(app.name)}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate font-medium text-zinc-50">{app.name}</p>
                        <p className="truncate text-xs text-zinc-400">{app.description ?? "—"}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-white/[0.07] px-2.5 py-1 font-mono text-xs text-zinc-200">
                      v{app.version}
                    </span>
                  </td>
                  <td className="px-4 py-3"><StatusChip status={app.status} /></td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(app.updated_at)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <ApplicationStatusToggle id={app.id} name={app.name} status={app.status} updatedAt={app.updated_at} />
                      <Link
                        href={`/admin/apps/${app.id}?tab=history`}
                        className="btn-ghost-native !min-h-9 !px-3 text-xs"
                        aria-label={`Histórico de ${app.name}`}
                      >
                        <History className="h-3.5 w-3.5" aria-hidden /> Histórico
                      </Link>
                      <Link
                        href={`/admin/apps/${app.id}`}
                        className="btn-primary-native !min-h-9 !px-3 text-xs"
                        aria-label={`Editar ${app.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-zinc-400">
                    Nenhuma aplicação encontrada para estes filtros. Se a lista está vazia, rode{" "}
                    <span className="font-mono">npm run db:migrate</span> (seed da migration 0007).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
        <span>
          {pagination.total} aplicação(ões) · página {pagination.page} de {pagination.pages}
        </span>
        <span className="ml-auto flex gap-2">
          {pagination.page > 1 ? (
            <Link href={pageLink(pagination.page - 1)} className="btn-ghost-native !min-h-9 !px-3 text-xs">
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden /> Anterior
            </Link>
          ) : (
            <span className="btn-ghost-native !min-h-9 !px-3 text-xs opacity-40">Anterior</span>
          )}
          {pagination.page < pagination.pages ? (
            <Link href={pageLink(pagination.page + 1)} className="btn-ghost-native !min-h-9 !px-3 text-xs">
              Próxima <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          ) : (
            <span className="btn-ghost-native !min-h-9 !px-3 text-xs opacity-40">Próxima</span>
          )}
        </span>
      </div>
    </div>
  );
}
