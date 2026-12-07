import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Plus } from "lucide-react";
import { ApplicationCreateForm } from "@/components/admin-app-create-form";
import { getCurrentUser } from "@/lib/current-user";

export const dynamic = "force-dynamic";

/** Cadastro de nova aplicação (somente papel `admin`). */
export default async function AdminAppCreatePage() {
  const me = await getCurrentUser().catch(() => null);
  if (!me) redirect("/login?next=/admin/apps/nova");
  if (me.role !== "admin") redirect("/dashboard");

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link href="/admin/apps" className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-100">
        <ChevronLeft className="h-4 w-4" aria-hidden /> Voltar para Aplicações
      </Link>
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Plus className="h-4 w-4" aria-hidden />
          </span>
          Nova aplicação
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Preencha os dados abaixo. A aplicação nasce com a versão 1 no histórico e pode ser
          editada logo em seguida.
        </p>
      </div>
      <ApplicationCreateForm />
    </div>
  );
}
