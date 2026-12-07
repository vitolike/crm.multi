import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { Chakra_Petch } from "next/font/google";
import "./globals.css";
import { AutoLogout } from "@/components/auto-logout";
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

const chakra = Chakra_Petch({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-chakra",
  display: "swap",
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const pathname = (await headers()).get("x-pathname");
  if (pathname === "/login") {
    return (
      <html lang="pt-BR" className={`dark ${chakra.variable}`} data-theme="dark">
        <body>{children}</body>
      </html>
    );
  }

  const scope = await getScope();

  let companies: { id: string; name: string }[] = [];
  let niches: { id: string; name: string }[] = [];
  let dbOk = true;
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    const [companyRows, nicheRows] = await Promise.all([listCompanies(), listNiches()]);
    companies = companyRows.map(({ company }) => ({ id: company.id, name: company.name }));
    niches = nicheRows.map((n) => ({ id: n.id, name: n.name }));
    user = await getCurrentUser().catch(() => null);
  } catch (err) {
    dbOk = false;
    console.error("[layout] falha ao carregar empresas/nichos:", err);
  }

  // Cookie de sessao presente mas usuario nao existe mais (excluido/desativado):
  // limpa a sessao em vez de deixar o navegador preso entre login e dashboard.
  if (dbOk && !user) {
    const hadSession = Boolean((await cookies()).get("crm_session")?.value);
    if (hadSession) {
      return (
        <html lang="pt-BR" className={`dark ${chakra.variable}`} data-theme="dark">
          <body>
            <AutoLogout />
          </body>
        </html>
      );
    }
  }

  return (
    <html lang="pt-BR" className={`dark ${chakra.variable}`} data-theme="dark">
      <body>
        <div className="flex min-h-screen">
          <Sidebar isAdmin={user?.role === "admin"} />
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
              <div className="border-b border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm text-amber-200 sm:px-6">
                Banco de dados indisponível — verifique <span className="font-mono">DATABASE_URL</span> e rode{" "}
                <span className="font-mono font-semibold">npm run db:migrate</span>.
              </div>
            )}
            <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
