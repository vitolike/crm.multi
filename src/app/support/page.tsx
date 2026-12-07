import { Ticket } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { SupportConsole } from "@/components/cx/support-console";
import { getScope } from "@/lib/scope";
import { listCompanies } from "@/lib/services";

export const dynamic = "force-dynamic";

async function resolveCompany(): Promise<string | null> {
  const { companyId } = await getScope();
  if (companyId) return companyId;
  const rows = await listCompanies();
  return rows[0]?.company.id ?? null;
}

export default async function SupportPage() {
  let companyId: string | null = null;
  try {
    companyId = await resolveCompany();
  } catch (err) {
    console.error("[support]", err);
    return <DbErrorPanel />;
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300">
            <Ticket className="h-4 w-4" aria-hidden />
          </span>
          Atendimento — Console unificado
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Tickets multicanal sobre os leads (contato unificado), com SLA, visão 360° em{" "}
          <code className="rounded bg-white/[0.06] px-1">GET /api/v1/cx/customers/:leadId/360</code> e artigos sugeridos da KB.
        </p>
      </div>
      {companyId ? <SupportConsole companyId={companyId} /> : (
        <div className="card-panel p-6 text-sm text-zinc-400">
          Nenhuma empresa cadastrada. Crie uma em <a className="text-sky-300 underline" href="/companies">Empresas</a> ou rode <code>npm run db:migrate</code>.
        </div>
      )}
    </div>
  );
}
