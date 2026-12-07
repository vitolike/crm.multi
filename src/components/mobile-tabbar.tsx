"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, LayoutDashboard, Megaphone, SquareKanban, Target, Users } from "lucide-react";

const items = [
  { href: "/dashboard", label: "Painel", icon: LayoutDashboard },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
  { href: "/campaigns", label: "Campanhas", icon: Megaphone },
  { href: "/niches", label: "Nichos", icon: Target },
  { href: "/companies", label: "Empresas", icon: Building2 },
];

/**
 * Tab bar inferior estilo iOS (telas < lg): vidro translucido, 6 destinos,
 * icone + rotulo, estado ativo em azul do sistema.
 */
export function MobileTabBar() {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/leads"
      ? pathname.startsWith("/leads")
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-[#05070d]/80 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <div className="flex">
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition active:scale-95 ${
                active ? "text-[#64b5ff]" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {active && (
                <span className="absolute top-0 h-[3px] w-8 rounded-full bg-[#0a84ff]" aria-hidden />
              )}
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
