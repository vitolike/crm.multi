"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  LayoutDashboard,
  Plug2,
  SquareKanban,
  Target,
  Users,
} from "lucide-react";

const items = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
  { href: "/niches", label: "Nichos", icon: Target },
  { href: "/companies", label: "Empresas", icon: Building2 },
  { href: "/integrations", label: "Integrações / API", icon: Plug2 },
];

export function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-zinc-950 text-white max-lg:hidden">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-black">
          C
        </div>
        <div>
          <p className="text-sm font-bold tracking-tight">CRM Multi</p>
          <p className="text-[11px] text-zinc-400">multi-nicho · multi-empresa</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        <p className="px-3 pt-2 pb-1 text-[10px] font-bold tracking-widest text-zinc-500 uppercase">
          Objetos
        </p>
        {items.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/leads"
              ? pathname.startsWith("/leads")
              : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link key={href} href={href} className={`link-nav ${active ? "link-nav-active" : ""}`}>
              <Icon className="h-4 w-4 shrink-0" aria-hidden />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="px-5 py-4 text-[11px] leading-relaxed text-zinc-500">
        Foco inicial: <span className="text-zinc-300">iGaming</span>
        <br />
        Schema <span className="font-mono text-zinc-300">crm_multi</span>
      </div>
    </aside>
  );
}
