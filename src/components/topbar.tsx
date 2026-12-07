"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Building2,
  ChevronDown,
  ChevronLeft,
  Layers,
  LogOut,
  Plus,
  Search,
  Spade,
  UserCog,
  UserRound,
} from "lucide-react";
import { logoutAction } from "@/app/auth-actions";
import { ROLE_LABELS } from "@/lib/roles";
import { COMPANY_COOKIE, NICHE_COOKIE } from "@/lib/scope-cookies";

interface TopbarUser {
  name: string;
  email: string;
  role: "admin" | "operator" | "viewer";
  companyId: string | null;
  companyName: string | null;
}

interface TopbarProps {
  companies: { id: string; name: string }[];
  niches: { id: string; name: string }[];
  companyId?: string;
  nicheId?: string;
  user?: TopbarUser | null;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function closeDetails(event: React.MouseEvent<HTMLElement>) {
  event.currentTarget.closest("details")?.removeAttribute("open");
}

/* Título da seção atual na topbar (mesmo padrão voltar + título do template). */
const SECTION_TITLES: { prefix: string; title: string }[] = [
  { prefix: "/dashboard", title: "Dashboard" },
  { prefix: "/leads/novo", title: "Novo lead" },
  { prefix: "/leads", title: "Leads" },
  { prefix: "/pipeline", title: "Pipeline" },
  { prefix: "/campaigns/nova", title: "Nova campanha" },
  { prefix: "/campaigns", title: "Campanhas" },
  { prefix: "/import", title: "Importar leads" },
  { prefix: "/niches", title: "Nichos" },
  { prefix: "/companies", title: "Empresas" },
  { prefix: "/integrations", title: "Integrações" },
  { prefix: "/admin/apps", title: "Aplicações" },
  { prefix: "/settings/users", title: "Usuários" },
  { prefix: "/settings/lead-fields", title: "Campos do lead" },
  { prefix: "/profile", title: "Meu perfil" },
];

function sectionTitle(pathname: string): string | null {
  let best: string | null = null;
  let bestLen = -1;
  for (const { prefix, title } of SECTION_TITLES) {
    if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && prefix.length > bestLen) {
      best = title;
      bestLen = prefix.length;
    }
  }
  return best;
}

function setCookie(name: string, value: string) {
  if (value) {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
  } else {
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

const segmentSelect =
  "max-w-36 cursor-pointer appearance-none bg-transparent pr-1 text-xs font-medium text-zinc-100 outline-none [&>option]:text-zinc-900";

export function Topbar({ companies, niches, companyId, nicheId, user }: TopbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const title = sectionTitle(pathname);
  const canCreateLead = user?.role === "admin" || user?.role === "operator";
  const searchRef = useRef<HTMLInputElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return (
    <header
      className={`sticky top-0 z-30 border-b border-white/[0.06] bg-[#05070d]/70 backdrop-blur-xl transition-shadow duration-300 ${
        scrolled ? "shadow-[0_8px_24px_rgb(0_0_0/0.35)]" : ""
      }`}
    >
      <div className="scroll-thin flex h-[52px] items-center gap-2 overflow-x-auto px-3 sm:px-5 lg:gap-3">
        {/* Mobile logo */}
        <div className="flex items-center gap-2 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#0a84ff] to-[#5e5ce6] text-white">
            <Spade className="h-4 w-4 fill-white" aria-hidden />
          </div>
          <span className="text-[13px] font-semibold tracking-tight">CRM Multi</span>
        </div>

        {/* Voltar + seção atual (padrão do banner do template) */}
        {title && pathname !== "/dashboard" && (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Voltar"
            className="hidden h-8 w-8 shrink-0 place-items-center rounded-full border border-white/[0.08] bg-white/[0.05] text-zinc-300 transition hover:bg-white/[0.10] hover:text-white active:scale-95 md:grid"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
        )}
        {title && (
          <span className="hidden shrink-0 text-sm font-semibold tracking-tight text-zinc-100 md:block" aria-current="page">
            {title}
          </span>
        )}
        {(title || user?.companyId) && <span className="hidden h-4 w-px shrink-0 bg-white/10 md:block" aria-hidden />}

        <div className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.05] p-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]">
            {user?.companyId ? (
              <span className="flex items-center gap-1.5 pr-1 pl-2 text-xs font-medium text-zinc-200">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-[#64b5ff]" aria-hidden />
                {user.companyName ?? "Minha empresa"}
              </span>
            ) : (
              <label className="flex items-center gap-1.5 pl-2 text-zinc-400">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-[#64b5ff]" aria-hidden />
                <select
                  className={segmentSelect}
                  value={companyId ?? ""}
                  onChange={(e) => {
                    setCookie(COMPANY_COOKIE, e.target.value);
                    router.refresh();
                  }}
                  aria-label="Empresa ativa"
                >
                  <option value="">Todas</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="h-4 w-px bg-white/10" aria-hidden />
            <label className="flex items-center gap-1.5 pr-2 pl-1 text-zinc-400">
              <Layers className="h-3.5 w-3.5 shrink-0 text-[#64b5ff]" aria-hidden />
              <select
                className={segmentSelect}
                value={nicheId ?? ""}
                onChange={(e) => {
                  setCookie(NICHE_COOKIE, e.target.value);
                  router.refresh();
                }}
                aria-label="Nicho ativo"
              >
                <option value="">Todos</option>
                {niches.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
        </div>

        <form action="/leads" method="get" className="relative mx-auto min-w-40 flex-1 transition-[max-width] duration-300 focus-within:max-w-lg sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            ref={searchRef}
            name="q"
            type="search"
            placeholder="Buscar lead por nome, e-mail, telefone, CPF…"
            className="field-input min-h-9 rounded-full !pr-12 !pl-9 text-[13px]"
            aria-label="Busca global de leads (Ctrl ou Command K)"
          />
          <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 items-center rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400 sm:flex">
            ⌘K
          </kbd>
        </form>

        {canCreateLead && (
          <Link href="/leads/novo" className="btn-primary-native min-h-9 shrink-0 px-3.5 text-[13px]" aria-label="Novo lead">
            <Plus className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Novo lead</span>
          </Link>
        )}

        {user && (
          <details className="relative">
            <summary
              className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.06] pr-2.5 pl-1 backdrop-blur transition hover:bg-white/[0.10] [&::-webkit-details-marker]:hidden"
              aria-label={`Conta de ${user.name}`}
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-[#0a84ff] to-[#5e5ce6] text-[11px] font-bold text-white">
                {initials(user.name)}
              </span>
              <span className="hidden max-w-32 truncate text-sm font-medium md:block">{user.name}</span>
              <ChevronDown className="h-4 w-4 text-zinc-400" aria-hidden />
            </summary>
            <div className="card-panel menu-pop absolute top-full right-0 z-50 mt-2 w-64 p-2 shadow-2xl shadow-black/50">
              <div className="border-b border-white/[0.07] px-3 py-2.5">
                <p className="truncate text-sm font-semibold text-zinc-50">{user.name}</p>
                <p className="truncate text-xs text-zinc-400">{user.email}</p>
                <p className="mt-1 text-xs font-medium text-blue-300">
                  {ROLE_LABELS[user.role]}
                  {user.companyName ? ` · ${user.companyName}` : ""}
                </p>
              </div>
              <Link
                href="/profile"
                onClick={closeDetails}
                className="mt-1 flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm text-zinc-200 transition hover:bg-white/[0.07]"
              >
                <UserRound className="h-4 w-4 text-blue-300" aria-hidden /> Meu perfil
              </Link>
              {user.role === "admin" && (
                <Link
                  href="/settings/users"
                  onClick={closeDetails}
                  className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm text-zinc-200 transition hover:bg-white/[0.07]"
                >
                  <UserCog className="h-4 w-4 text-blue-300" aria-hidden /> Usuários
                </Link>
              )}
              <form action={logoutAction}>
                <button
                  type="submit"
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-red-300 hover:bg-red-400/10"
                >
                  <LogOut className="h-4 w-4" aria-hidden /> Sair
                </button>
              </form>
            </div>
          </details>
        )}
      </div>
    </header>
  );
}
