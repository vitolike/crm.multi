import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@heroui/react/card";
import { Chip, ChipLabel } from "@heroui/react/chip";
import { ArrowRight, Building2, Target, Trophy, Users } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { StatusChip } from "@/components/status-chip";
import { formatDate } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { getStats, listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const scope = await getScope();

  let stats, niches, companies;
  try {
    [stats, niches, companies] = await Promise.all([
      getStats(scope.companyId, scope.nicheId),
      listNiches(),
      listCompanies(),
    ]);
  } catch (err) {
    console.error("[dashboard]", err);
    return <DbErrorPanel />;
  }

  const nicheById = new Map(niches.map((n) => [n.id, n]));
  const companyName = new Map(companies.map(({ company }) => [company.id, company.name]));
  const conversion = stats.total > 0 ? Math.round((stats.won / stats.total) * 100) : 0;

  const cards = [
    { label: "Total de leads", value: stats.total, icon: Users, hint: "no escopo atual" },
    { label: "Convertidos", value: stats.won, icon: Trophy, hint: `${conversion}% da base` },
    { label: "Nichos ativos", value: niches.filter((n) => n.isActive).length, icon: Target, hint: `${niches.length} cadastrados` },
    { label: "Empresas", value: companies.length, icon: Building2, hint: "operando no CRM" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Visão geral dos leads por empresa e nicho
            {scope.companyId || scope.nicheId ? " (escopo do seletor do topo aplicado)" : ""}.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/leads/novo" className="btn-ghost-native">Novo lead</Link>
          <Link href="/pipeline" className="btn-primary-native">
            Abrir pipeline <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </div>

      {stats.total === 0 && (
        <div className="card-panel p-5 text-sm text-zinc-600">
          Nenhum lead ainda neste escopo. Crie um lead manualmente, importe pela API
          (<Link href="/integrations" className="font-medium text-blue-700 underline">ver exemplos</Link>) ou
          rode o seed com leads de demonstração (<span className="font-mono">npm run db:migrate</span>).
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, icon: Icon, hint }) => (
          <Card key={label}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardDescription>{label}</CardDescription>
                <Icon className="h-5 w-5 text-blue-600" aria-hidden />
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">{value}</p>
              <p className="mt-1 text-xs text-zinc-500">{hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Leads recentes</CardTitle>
            <CardDescription>Últimos registros criados</CardDescription>
          </CardHeader>
          <CardContent>
            {stats.recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-zinc-500">Sem leads recentes.</p>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {stats.recent.map((lead) => (
                  <li key={lead.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/leads/${lead.id}`} className="font-medium text-zinc-900 hover:text-blue-700 hover:underline">
                        {lead.name}
                      </Link>
                      <p className="truncate text-xs text-zinc-500">
                        {lead.email ?? "—"} · {companyName.get(lead.companyId) ?? ""} · {nicheById.get(lead.nicheId)?.name ?? ""}
                      </p>
                    </div>
                    <StatusChip status={lead.status} stages={nicheById.get(lead.nicheId)?.stages} />
                    <span className="text-xs text-zinc-400">{formatDate(lead.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Por etapa</CardTitle>
            </CardHeader>
            <CardContent>
              {stats.byStatus.length === 0 ? (
                <p className="text-sm text-zinc-500">Sem dados.</p>
              ) : (
                <ul className="space-y-2">
                  {stats.byStatus.map((row) => (
                    <li key={row.status} className="flex items-center justify-between gap-2 text-sm">
                      <Chip color="default" variant="soft" size="sm">
                        <ChipLabel>{row.status}</ChipLabel>
                      </Chip>
                      <span className="font-semibold">{row.value}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Por nicho</CardTitle>
            </CardHeader>
            <CardContent>
              {stats.byNiche.length === 0 ? (
                <p className="text-sm text-zinc-500">Sem dados.</p>
              ) : (
                <ul className="space-y-3">
                  {stats.byNiche.map((row) => (
                    <li key={row.nicheId} className="text-sm">
                      <div className="mb-1 flex justify-between">
                        <span className="font-medium">{row.name}</span>
                        <span className="text-zinc-500">{row.value}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className="h-full rounded-full bg-blue-600"
                          style={{ width: `${stats.total ? Math.max(4, Math.round((row.value / stats.total) * 100)) : 0}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
