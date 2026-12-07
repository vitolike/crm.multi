"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { COMPANY_COOKIE, NICHE_COOKIE } from "@/lib/scope-cookies";

interface TopbarProps {
  companies: { id: string; name: string }[];
  niches: { id: string; name: string }[];
  companyId?: string;
  nicheId?: string;
}

function setCookie(name: string, value: string) {
  if (value) {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
  } else {
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

export function Topbar({ companies, niches, companyId, nicheId }: TopbarProps) {
  const router = useRouter();

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        {/* Mobile logo */}
        <div className="flex items-center gap-2 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-black text-white">
            C
          </div>
          <span className="text-sm font-bold">CRM Multi</span>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-500">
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

        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-500">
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

        <nav className="ml-auto flex items-center gap-1 lg:hidden">
          <a href="/dashboard" className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100">Painel</a>
          <a href="/pipeline" className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100">Pipeline</a>
          <a href="/niches" className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100">Nichos</a>
          <a href="/companies" className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100">Empresas</a>
        </nav>

        <Link href="/leads/novo" className="btn-primary-native">
          <Plus className="h-4 w-4" aria-hidden />
          Novo lead
        </Link>
      </div>
    </header>
  );
}
