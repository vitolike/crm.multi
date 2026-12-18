"use client";

/**
 * Sidebar do CRM Multi (telas >= lg; no mobile a navegação é a MobileTabBar).
 *
 * Menos poluição, mais controle:
 *  - dois modos: rail de ícones (colapsado, padrão) e expandido (w-60);
 *  - grupos em acordeão: por padrão só o grupo da página atual fica aberto;
 *    a preferência por grupo é persistida (crm-sidebar-groups);
 *  - atalho ⌘B / Ctrl+B recolhe/expande (prefere não interferir em inputs);
 *  - foco visível em todos os controles (WCAG 2.1 AA).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Database, PanelLeftClose, PanelLeftOpen, Search, Spade } from "lucide-react";
import { NavGroup } from "./sidebar-group";
import { groupIdOfPath, isActiveHref, NAV_GROUPS } from "./sidebar-nav";

const STORAGE_KEY = "crm-sidebar-collapsed";
const GROUPS_KEY = "crm-sidebar-groups";

/** Foca a busca global da topbar (mesmo atalho ⌘K exibido no template). */
function focusGlobalSearch() {
  window.scrollTo({ top: 0, behavior: "smooth" });
  document.querySelector<HTMLInputElement>('input[name="q"]')?.focus();
}

export function Sidebar({ isAdmin = false, canImport = false }: { isAdmin?: boolean; canImport?: boolean }) {
  const pathname = usePathname();
  // Começa colapsado por padrão; a preferência salva no localStorage prevalece.
  const [collapsed, setCollapsed] = useState(true);
  // Grupos abertos do acordeão (só no modo expandido). Vazio = padrão:
  // apenas o grupo da página atual (aberto pelo efeito abaixo).
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
      const raw = window.localStorage.getItem(GROUPS_KEY);
      if (raw) setOpenGroups(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      /* localStorage indisponível: mantém padrões */
    }
  }, []);

  // Auto-abre o grupo da página atual ao navegar (contexto sempre visível).
  useEffect(() => {
    const gid = groupIdOfPath(pathname);
    if (!gid) return;
    setOpenGroups((prev) => {
      if (prev[gid]) return prev;
      const next = { ...prev, [gid]: true };
      try {
        window.localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* ignora */
      }
      return next;
    });
  }, [pathname]);

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignora */
      }
      return next;
    });
  }, []);

  // ⌘B / Ctrl+B recolhe/expande (não interfere dentro de campos de texto).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "b") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const toggleGroup = useCallback((id: string) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* ignora */
      }
      return next;
    });
  }, []);

  const isActive = useCallback((href: string) => isActiveHref(pathname, href), [pathname]);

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
          className={`flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.05] transition hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0a84ff]/70 ${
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
            className="grid h-9 w-full place-items-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0a84ff]/70"
          >
            <Search className="h-4 w-4" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            onClick={focusGlobalSearch}
            className="flex h-9 w-full items-center gap-2 rounded-[10px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-[13px] text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0a84ff]/70"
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
        {NAV_GROUPS.map((group) => (
          <NavGroup
            key={group.id}
            group={group}
            collapsed={collapsed}
            open={Boolean(openGroups[group.id])}
            onToggle={() => toggleGroup(group.id)}
            isAdmin={isAdmin}
            canImport={canImport}
            isActive={isActive}
          />
        ))}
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
            <kbd className="ml-auto rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-medium text-zinc-500">
              ⌘B
            </kbd>
          </>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expandir sidebar (⌘B)" : "Recolher sidebar (⌘B)"}
          title={collapsed ? "Expandir sidebar (⌘B)" : "Recolher sidebar (⌘B)"}
          className={`grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition hover:bg-white/[0.08] hover:text-zinc-100 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0a84ff]/70 ${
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