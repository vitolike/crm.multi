import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { AutoLogout } from "@/components/auto-logout";
import { MobileTabBar } from "@/components/mobile-tabbar";
import { Sidebar } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { listCompanies, listNiches } from "@/lib/services";
import { getCurrentUser } from "@/lib/current-user";
import { getScope } from "@/lib/scope";

export const metadata: Metadata = {
  title: "CRM Multi — multi-nicho & multi-empresa",
  description: "CRM multi-nicho e multi-empresa com foco inicial em iGaming. Leads, pipeline, nichos, empresas e API de integração.",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const pathname = (await headers()).get("x-pathname");
  if (pathname === "/login") {
    return (
      <html lang="pt-BR" className="dark" data-theme="dark">
        <body>{children}</body>
      </html>
    );
  }

  // Escopo (1 query de usuario, cacheada) em paralelo com empresas/nichos:
  // sequencial custava um round-trip extra por request.
  const scopePromise = getScope();

  let companies: { id: string; name: string }[] = [];
  let niches: { id: string; name: string }[] = [];
  let dbOk = true;
  try {
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = companyRows.map(({ company }) => ({ id: company.id, name: company.name }));
    niches = nicheRows.map((n) => ({ id: n.id, name: n.name }));
  } catch (err) {
    dbOk = false;
    console.error("[layout] falha ao carregar empresas/nichos:", err);
  }
  const [scope, currentUser] = await Promise.all([
    scopePromise,
    getCurrentUser().catch(() => null),
  ]);
  const user: Awaited<ReturnType<typeof getCurrentUser>> = dbOk ? currentUser : null;

  // Cookie de sessao presente mas usuario nao existe mais (excluido/desativado):
  // limpa a sessao em vez de deixar o navegador preso entre login e dashboard.
  if (dbOk && !user) {
    const hadSession = Boolean((await cookies()).get("crm_session")?.value);
    if (hadSession) {
      return (
        <html lang="pt-BR" className="dark" data-theme="dark">
          <body>
            <AutoLogout />
          </body>
        </html>
      );
    }
  }

  return (
    <html lang="pt-BR" className="dark" data-theme="dark">
      <body>
        <div className="flex min-h-screen">
          <Sidebar
            isAdmin={user?.role === "admin"}
            canImport={user?.role === "admin" || user?.role === "operator"}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar
              companies={companies}
              niches={niches}
              companyId={scope.companyId}
              nicheId={scope.nicheId}
              user={
                user
                  ? {
                      ...user,
                      companyName: user.companyId
                        ? (companies.find((c) => c.id === user.companyId)?.name ?? null)
                        : null,
                    }
                  : null
              }
            />
            {!dbOk && (
              <div className="border-b border-blue-500/30 bg-blue-500/10 px-4 py-2 text-sm text-blue-200 sm:px-6">
                Banco de dados indisponível — verifique <span className="font-mono">DATABASE_URL</span> e rode{" "}
                <span className="font-mono font-semibold">npm run db:migrate</span>.
              </div>
            )}
            <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-4 pb-24 sm:px-6 lg:px-8 lg:pt-6 lg:pb-10">{children}</main>
            <MobileTabBar />
          </div>
        </div>
      </body>
    </html>
  );
}
