"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  ChevronDown,
  Layers,
  LayoutDashboard,
  LogOut,
  Plus,
  Search,
  Spade,
  SquareKanban,
  Target,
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

function setCookie(name: string, value: string) {
  if (value) {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
  } else {
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

export function Topbar({ companies, niches, companyId, nicheId, user }: TopbarProps) {
  const router = useRouter();
  const canCreateLead = user?.role === "admin" || user?.role === "operator";

  return (
    <header className="sticky top-0 z-30 border-b border-[#1e2c25] bg-[#0b100e]/85 backdrop-blur">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        {/* Mobile logo */}
        <div className="flex items-center gap-2 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-400 text-zinc-950">
            <Spade className="h-4 w-4 fill-zinc-950" aria-hidden />
          </div>
          <span className="font-display text-sm font-bold tracking-wide">CRM Multi</span>
        </div>

        {user?.companyId ? (
          <span className="flex min-h-11 items-center gap-2 rounded-xl border border-zinc-700 bg-[#0d1410] px-3 text-xs font-semibold text-zinc-200">
            <Building2 className="h-3.5 w-3.5 text-amber-400" aria-hidden />
            {user.companyName ?? "Minha empresa"}
          </span>
        ) : (
        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
          <Building2 className="h-3.5 w-3.5 text-amber-400" aria-hidden />
          Empresa
          <select
            className="field-input !w-auto !py-1.5"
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

        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
          <Layers className="h-3.5 w-3.5 text-amber-400" aria-hidden />
          Nicho
          <select
            className="field-input !w-auto !py-1.5"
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

        <form action="/leads" method="get" className="relative min-w-44 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            name="q"
            type="search"
            placeholder="Buscar lead por nome, e-mail, telefone, CPF…"
            className="field-input !pl-9"
            aria-label="Busca global de leads"
          />
        </form>

        <nav className="ml-auto flex items-center gap-1 lg:hidden" aria-label="Navegação principal">
          <a href="/dashboard" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800">
            <LayoutDashboard className="h-4 w-4" aria-hidden />Painel
          </a>
          <a href="/pipeline" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800">
            <SquareKanban className="h-4 w-4" aria-hidden />Pipeline
          </a>
          <a href="/niches" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800">
            <Target className="h-4 w-4" aria-hidden />Nichos
          </a>
          <a href="/companies" className="flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800">
            <Building2 className="h-4 w-4" aria-hidden />Empresas
          </a>
        </nav>

        {canCreateLead && (
          <Link href="/leads/novo" className="btn-primary-native">
            <Plus className="h-4 w-4" aria-hidden />
            Novo lead
          </Link>
        )}

        {user && (
          <details className="relative">
            <summary
              className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border border-zinc-700 bg-[#18231e] pr-2.5 pl-1.5 transition hover:bg-[#1f2d26] [&::-webkit-details-marker]:hidden"
              aria-label={`Conta de ${user.name}`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-zinc-950">
                {initials(user.name)}
              </span>
              <span className="hidden max-w-32 truncate text-sm font-medium md:block">{user.name}</span>
              <ChevronDown className="h-4 w-4 text-zinc-400" aria-hidden />
            </summary>
            <div className="card-panel absolute top-full right-0 z-50 mt-2 w-64 p-2 shadow-2xl shadow-black/50">
              <div className="border-b border-zinc-800 px-3 py-2.5">
                <p className="truncate text-sm font-semibold text-zinc-50">{user.name}</p>
                <p className="truncate text-xs text-zinc-400">{user.email}</p>
                <p className="mt-1 text-xs font-medium text-amber-300">
                  {ROLE_LABELS[user.role]}
                  {user.companyName ? ` · ${user.companyName}` : ""}
                </p>
              </div>
              <Link
                href="/profile"
                onClick={closeDetails}
                className="mt-1 flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm text-zinc-200 hover:bg-zinc-800"
              >
                <UserRound className="h-4 w-4 text-amber-300" aria-hidden /> Meu perfil
              </Link>
              {user.role === "admin" && (
                <Link
                  href="/settings/users"
                  onClick={closeDetails}
                  className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm text-zinc-200 hover:bg-zinc-800"
                >
                  <UserCog className="h-4 w-4 text-amber-300" aria-hidden /> Usuários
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
