"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AppWindow,
  BarChart3,
  BookOpen,
  Bot,
  BrainCircuit,
  Building2,
  Code2,
  Gamepad2,
  Database,
  Inbox,
  LayoutDashboard,
  ListOrdered,
  Megaphone,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plug2,
  RadioTower,
  ScrollText,
  Search,
  Send,
  SlidersHorizontal,
  Spade,
  SquareKanban,
  Tags,
  Target,
  Ticket,
  TrendingUp,
  Trophy,
  Upload,
  UserCog,
  Users,
  Workflow,
  Zap,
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
      { href: "/listas", label: "Listas", icon: Trophy },
      { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
      { href: "/campaigns", label: "Campanhas", icon: Megaphone },
      { href: "/import", label: "Importar", icon: Upload, operatorOnly: true },
    ],
  },
  {
    label: "Chat & Automação",
    items: [
      { href: "/chat", label: "Visão geral", icon: MessagesSquare },
      { href: "/chat/flows", label: "Fluxos", icon: Workflow },
      { href: "/chat/inbox", label: "Inbox", icon: Inbox },
      { href: "/chat/broadcasts", label: "Transmissões", icon: Send },
      { href: "/chat/growth", label: "Gatilhos", icon: Zap },
      { href: "/chat/knowledge", label: "IA & Conhecimento", icon: BrainCircuit },
      { href: "/chat/channels", label: "Canais", icon: RadioTower },
      { href: "/chat/sequences", label: "Sequências", icon: ListOrdered },
      { href: "/chat/tags", label: "Tags & Automações", icon: Tags },
      { href: "/chat/analytics", label: "Chat Analytics", icon: BarChart3 },
    ],
  },
  {
    label: "Atendimento & CX",
    items: [
      { href: "/support", label: "Atendimento", icon: Ticket },
      { href: "/knowledge", label: "Conhecimento", icon: BookOpen },
      { href: "/automation", label: "Automação", icon: Workflow },
      { href: "/insights", label: "Insights CX", icon: TrendingUp },
      { href: "/chat/knowledge", label: "Bot & IA (chat)", icon: Bot },
    ],
  },
  {
    label: "iGaming",
    items: [
      { href: "/igaming", label: "Engajamento & Retenção", icon: Gamepad2 },
    ],
  },
  {
    label: "Configuração",
    items: [
      { href: "/niches", label: "Nichos", icon: Target },
      { href: "/companies", label: "Empresas", icon: Building2 },
      { href: "/settings/lead-fields", label: "Campos do lead", icon: SlidersHorizontal, adminOnly: true },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/integrations", label: "Integrações", icon: Plug2 },
      { href: "/developers", label: "API para desenvolvedores", icon: Code2 },
      { href: "/admin/apps", label: "Aplicações", icon: AppWindow, adminOnly: true },
      { href: "/admin/audit", label: "Auditoria & logs", icon: ScrollText, adminOnly: true },
      { href: "/settings/users", label: "Usuários", icon: UserCog, adminOnly: true },
    ],
  },
];

const STORAGE_KEY = "crm-sidebar-collapsed";

/** Foca a busca global da topbar (mesmo atalho ⌘K exibido no template). */
function focusGlobalSearch() {
  window.scrollTo({ top: 0, behavior: "smooth" });
  document.querySelector<HTMLInputElement>('input[name="q"]')?.focus();
}

export function Sidebar({ isAdmin = false, canImport = false }: { isAdmin?: boolean; canImport?: boolean }) {
  const pathname = usePathname();
  // Começa colapsado por padrão; a preferência salva no localStorage prevalece.
  const [collapsed, setCollapsed] = useState(true);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      /* localStorage indisponível: mantém expandida */
    }
  }, []);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignora */
      }
      return next;
    });
  };

  const isActive = (href: string) =>
    href === "/leads"
      ? pathname.startsWith("/leads")
      : href === "/chat"
        ? pathname === "/chat"
        : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      className={`sticky top-0 flex h-dvh shrink-0 flex-col border-r border-white/[0.06] bg-[#05070d]/70 text-zinc-100 backdrop-blur-2xl transition-[width] duration-300 max-lg:hidden ${
        collapsed ? "w-[76px]" : "w-60"
      }`}
    >
      {/* Workspace (mesmo padrão do topo da sidebar do template) */}
      <div className="px-3 pt-3 pb-2">
        <Link
          href="/dashboard"
          title={collapsed ? "CRM Multi" : undefined}
          aria-label="CRM Multi — ir para o Dashboard"
          className={`flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.05] transition hover:bg-white/[0.08] ${
            collapsed ? "justify-center px-2 py-2" : "px-2.5 py-2"
          }`}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#0a84ff] to-[#5e5ce6] shadow-[0_4px_16px_rgb(10_132_255/0.4)]">
            <Spade className="h-4 w-4 fill-white" aria-hidden />
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold tracking-tight text-white">CRM Multi</span>
              <span className="block truncate text-[11px] text-zinc-500">multi-nicho · multi-empresa</span>
            </span>
          )}
        </Link>
      </div>

      {/* Busca global (dispara o campo ⌘K da topbar) */}
      <div className="px-3 pb-1">
        {collapsed ? (
          <button
            type="button"
            onClick={focusGlobalSearch}
            title="Buscar lead (⌘K)"
            aria-label="Buscar lead"
            className="grid h-9 w-full place-items-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-200"
          >
            <Search className="h-4 w-4" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            onClick={focusGlobalSearch}
            className="flex h-9 w-full items-center gap-2 rounded-[10px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-[13px] text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-300"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">Buscar lead…</span>
            <kbd className="ml-auto flex items-center rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
              ⌘K
            </kbd>
          </button>
        )}
      </div>

      <nav className="scroll-thin flex-1 overflow-y-auto px-3 pb-3" aria-label="Navegação principal">
        {groups.map((group) => {
          const visible = group.items.filter(
            (item) => (!item.adminOnly || isAdmin) && (!item.operatorOnly || canImport),
          );
          if (visible.length === 0) return null;
          return (
            <div key={group.label}>
              {collapsed ? (
                <div className="mx-2 pt-5 pb-1.5" aria-hidden>
                  <div className="h-px bg-white/[0.07]" />
                </div>
              ) : (
                <p className="nav-section-label">{group.label}</p>
              )}
              <div className="space-y-0.5">
                {visible.map(({ href, label, icon: Icon }) => {
                  const active = isActive(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      title={collapsed ? label : undefined}
                      aria-label={collapsed ? label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={`link-nav group ${active ? "link-nav-active" : ""} ${
                        collapsed ? "justify-center !px-0" : ""
                      }`}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          active ? "text-[#64b5ff]" : "text-zinc-500 group-hover:text-zinc-300"
                        }`}
                        aria-hidden
                      />
                      {!collapsed && <span className="truncate">{label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div
        className={`flex items-center gap-1.5 border-t border-white/[0.06] px-4 py-3 text-[10px] text-zinc-600 ${
          collapsed ? "flex-col !px-2" : ""
        }`}
      >
        {!collapsed && (
          <>
            <Database className="h-3 w-3" aria-hidden />
            <span className="font-mono">crm_multi</span>
            <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#0a84ff]" aria-hidden />
          </>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expandir sidebar" : "Recolher sidebar"}
          title={collapsed ? "Expandir sidebar" : "Recolher sidebar"}
          className={`grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-100 active:scale-95 ${
            collapsed ? "" : "ml-1"
          }`}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden />
          )}
        </button>
      </div>
    </aside>
  );
}
