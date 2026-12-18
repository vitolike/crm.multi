"use client";

/**
 * Um grupo de navegação da sidebar. Dois modos:
 *  - expandida (sidebar aberta): cabeçalho-acordeão (botão real com
 *    aria-expanded/aria-controls) + itens quando aberto;
 *  - colapsada (rail de ícones): divisor + links só-ícone com title e
 *    aria-label (tooltips nativos — não são cortados pelo overflow do nav).
 */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { NavGroupDef } from "./sidebar-nav";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0a84ff]/70";

interface NavGroupProps {
  group: NavGroupDef;
  collapsed: boolean;
  open: boolean;
  onToggle: () => void;
  isAdmin: boolean;
  canImport: boolean;
  isActive: (href: string) => boolean;
}

export function NavGroup({ group, collapsed, open, onToggle, isAdmin, canImport, isActive }: NavGroupProps) {
  const visible = group.items.filter(
    (item) => (!item.adminOnly || isAdmin) && (!item.operatorOnly || canImport),
  );
  if (visible.length === 0) return null;
  const activeInGroup = visible.some((item) => isActive(item.href));

  /* ---------------------------------------------------- rail colapsado */
  if (collapsed) {
    return (
      <div>
        <div className="mx-2 pt-4 pb-1.5" aria-hidden>
          <div className="h-px bg-white/[0.07]" />
        </div>
        <div className="space-y-0.5">
          {visible.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                title={label}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={`link-nav group justify-center !px-0 ${FOCUS} ${active ? "link-nav-active" : ""}`}
              >
                <Icon
                  className={`h-[17px] w-[17px] shrink-0 ${active ? "text-[#64b5ff]" : "text-zinc-500 group-hover:text-zinc-300"}`}
                  aria-hidden
                />
              </Link>
            );
          })}
        </div>
      </div>
    );
  }

  /* ------------------------------------------------------- acordeão */
  const panelId = `nav-group-${group.id}`;
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        title={`${open ? "Recolher" : "Expandir"} ${group.label}`}
        className={`group flex min-h-8 w-full items-center gap-1.5 rounded-[10px] px-2.5 pt-4 pb-1 text-left ${FOCUS}`}
      >
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-zinc-600 transition-transform duration-200 group-hover:text-zinc-400 ${open ? "rotate-90" : ""}`}
          aria-hidden
        />
        <span className="text-[11px] font-medium text-zinc-500 transition group-hover:text-zinc-300">
          {group.label}
        </span>
        {activeInGroup && !open ? (
          <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#0a84ff]" aria-label="contém a página atual" />
        ) : null}
      </button>
      {open ? (
        <div id={panelId} className="space-y-0.5">
          {visible.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`link-nav group ${FOCUS} ${active ? "link-nav-active" : ""}`}
              >
                <Icon
                  className={`h-[17px] w-[17px] shrink-0 ${active ? "text-[#64b5ff]" : "text-zinc-500 group-hover:text-zinc-300"}`}
                  aria-hidden
                />
                <span className="truncate">{label}</span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}