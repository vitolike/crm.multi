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
  Upload,
  UserCog,
  Users,
} from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
  operatorOnly?: boolean;
}

const groups: { label: string; items: NavItem[] }[] = [
  {
    label: "Operação",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/leads", label: "Leads", icon: Users },
      { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
      { href: "/import", label: "Importar", icon: Upload, operatorOnly: true },
    ],
  },
  {
    label: "Configuração",
    items: [
      { href: "/niches", label: "Nichos", icon: Target },
      { href: "/companies", label: "Empresas", icon: Building2 },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/integrations", label: "Integrações / API", icon: Plug2 },
      { href: "/settings/users", label: "Usuários", icon: UserCog, adminOnly: true },
    ],
  },
];

export function Sidebar({ isAdmin = false, canImport = false }: { isAdmin?: boolean; canImport?: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/leads"
      ? pathname.startsWith("/leads")
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-white/[0.06] bg-[#05070d]/70 text-zinc-100 backdrop-blur-2xl max-lg:hidden">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#0a84ff] shadow-[0_4px_16px_rgb(10_132_255/0.4)]">
          <Spade className="h-4 w-4 fill-white" aria-hidden />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold tracking-tight text-white">CRM Multi</p>
          <p className="truncate text-[10px] text-zinc-500">multi-nicho · multi-empresa</p>
        </div>
      </div>

      <nav className="flex-1 px-3 pb-3" aria-label="Navegação principal">
        {groups.map((group, gi) => {
          const visible = group.items.filter(
            (item) => (!item.adminOnly || isAdmin) && (!item.operatorOnly || canImport),
          );
          if (visible.length === 0) return null;
          return (
            <div key={group.label}>
              <p className={`px-2.5 pb-1 text-[11px] font-medium text-zinc-500 ${gi === 0 ? "pt-1" : "pt-4"}`}>
                {group.label}
              </p>
              <div className="space-y-0.5">
                {visible.map(({ href, label, icon: Icon }) => {
                  const active = isActive(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`link-nav ${active ? "link-nav-active" : ""}`}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${active ? "text-[#64b5ff]" : "text-zinc-500"}`}
                        aria-hidden
                      />
                      <span className="truncate">{label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="flex items-center gap-1.5 border-t border-white/[0.06] px-4 py-3 text-[10px] text-zinc-600">
        <Database className="h-3 w-3" aria-hidden />
        <span className="font-mono">crm_multi</span>
        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#0a84ff]" aria-hidden />
      </div>
    </aside>
  );
}
