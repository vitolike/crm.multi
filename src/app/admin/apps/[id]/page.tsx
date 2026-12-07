import Link from "next/link";
import { notFound as nextNotFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { ApplicationEditForm } from "@/components/admin-app-form";
import { getCurrentUser } from "@/lib/current-user";
import {
  applicationToApi,
  getApplication,
  getApplicationHistory,
} from "@/lib/admin-apps";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const VALID_TABS = ["general", "settings", "metadata", "preview", "history"] as const;
type TabId = (typeof VALID_TABS)[number];

/** Tela de edição de uma aplicação (somente papel `admin`). */
export default async function AdminAppEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getCurrentUser().catch(() => null);
  if (!me) redirect("/login?next=/admin/apps");
  if (me.role !== "admin") redirect("/dashboard");

  const { id } = await params;
  const sp = await searchParams;
  const tabParam = typeof sp.tab === "string" ? sp.tab : "general";
  const initialTab: TabId = (VALID_TABS as readonly string[]).includes(tabParam)
    ? (tabParam as TabId)
    : "general";

  try {
    const [app, history] = await Promise.all([getApplication(id), getApplicationHistory(id)]);
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Link href="/admin/apps" className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-100">
          <ChevronLeft className="h-4 w-4" aria-hidden /> Voltar para Aplicações
        </Link>
        <div>
          <h1 className="text-xl font-bold tracking-tight">{app.name}</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Edite os dados gerais, configurações e metadados. Use a aba <strong>Preview</strong> para
            revisar antes de salvar; cada salvamento cria uma nova versão no histórico.
          </p>
        </div>
        <ApplicationEditForm
          application={applicationToApi(app)}
          history={history}
          initialTab={initialTab}
        />
      </div>
    );
  } catch (err) {
    if (err instanceof AppError && err.status === 404) {
      console.error(`[admin/apps/${id}] não encontrada`);
      return nextNotFound();
    }
    console.error(`[admin/apps/${id}]`, err);
    return <DbErrorPanel />;
  }
}
