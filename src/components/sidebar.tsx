"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  Database,
  LayoutDashboard,
  Plug2,
  Spade,
  SquareKanban,
  Target,
  UserCog,
  Users,
} from "lucide-react";

const items = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
  { href: "/niches", label: "Nichos", icon: Target },
  { href: "/companies", label: "Empresas", icon: Building2 },
  { href: "/integrations", label: "Integrações / API", icon: Plug2 },
  { href: "/settings/users", label: "Usuários", icon: UserCog, adminOnly: true },
];

export function Sidebar({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-[#1e2c25] bg-[#0b100e] text-zinc-100 max-lg:hidden">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400 text-zinc-950 shadow-[0_0_24px_rgb(227_179_65/0.25)]">
          <Spade className="h-5 w-5 fill-zinc-950" aria-hidden />
        </div>
        <div>
          <p className="font-display text-[15px] font-bold tracking-wide text-zinc-50">CRM Multi</p>
          <p className="text-[11px] text-zinc-400">multi-nicho · multi-empresa</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        <p className="px-3 pt-2 pb-1 text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
          Objetos
        </p>
        {items
          .filter((item) => !item.adminOnly || isAdmin)
          .map(({ href, label, icon: Icon }) => {
          const active =
            href === "/leads"
              ? pathname.startsWith("/leads")
              : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`link-nav ${active ? "link-nav-active" : ""}`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="px-5 py-4 text-[11px] leading-relaxed text-zinc-400">
        Foco inicial: <span className="font-semibold text-amber-300">iGaming</span>
        <br />
        <span className="inline-flex items-center gap-1.5">
          <Database className="h-3 w-3" aria-hidden />
          Schema <span className="font-mono text-zinc-300">crm_multi</span>
        </span>
      </div>
    </aside>
  );
}
