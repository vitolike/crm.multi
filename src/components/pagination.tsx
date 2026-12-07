import Link from "next/link";
import { ChevronDown, ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight } from "lucide-react";
import { SelectInput, TextInput } from "@/components/form-fields";

export type PaginationParams = Record<string, string | undefined>;

/** Monta href preservando filtros; overrides vencem (undefined remove a chave). */
export function buildPageHref(
  pathname: string,
  params: PaginationParams,
  overrides: PaginationParams = {},
): string {
  const sp = new URLSearchParams();
  const merged: PaginationParams = { ...params, ...overrides };
  for (const [k, v] of Object.entries(merged)) {
    if (v !== undefined && v !== "") sp.set(k, v);
  }
  const qs = sp.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

const pageBtn =
  "btn-ghost-native h-9 px-3 text-sm";
const pageBtnActive =
  "inline-flex h-9 items-center justify-center rounded-full bg-[#0a84ff] px-3 text-sm font-semibold text-white";

function HiddenParams({ params, exclude }: { params: PaginationParams; exclude: string[] }) {
  return (
    <>
      {Object.entries(params)
        .filter(([k, v]) => v && !exclude.includes(k))
        .map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
    </>
  );
}

/**
 * Paginacao server-side reutilizavel: primeira/anterior/numeros/proxima/ultima,
 * seletor de itens por pagina e "ir para pagina", preservando filtros na URL.
 * Props: page, pages, limit (itens/pagina atual), total + params atuais.
 */
export function Pagination({
  pathname = "/leads",
  page,
  pages,
  limit,
  total,
  params,
  perPageOptions = [10, 25, 50, 100],
}: {
  pathname?: string;
  page: number;
  pages: number;
  limit: number;
  total: number;
  params: PaginationParams;
  perPageOptions?: number[];
}) {
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);

  const windowPages: number[] = [];
  const start = Math.max(1, Math.min(page - 2, pages - 4));
  const end = Math.min(pages, start + 4);
  for (let p = Math.max(1, start); p <= end; p++) windowPages.push(p);

  const linkCls = `${pageBtn} hover:bg-white/[0.12]`;
  const disabledCls = `${pageBtn} opacity-50`;

  return (
    <nav aria-label="Paginação" className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
        <span aria-live="polite">
          {from}–{to} de {total} registro(s)
        </span>
        <form method="get" action={pathname} className="flex items-end gap-2">
          <HiddenParams params={params} exclude={["page", "limit", "per_page"]} />
          <div className="relative w-[110px]">
            <SelectInput
              id="pagination-per-page"
              name="per_page"
              label="Por página"
              size="sm"
              defaultValue={String(limit)}
              options={perPageOptions.map((n) => ({ value: String(n), label: String(n) }))}
            />
            <ChevronDown
              className="pointer-events-none absolute right-2.5 bottom-2.5 h-4 w-4 text-zinc-500"
              aria-hidden
            />
          </div>
          <button type="submit" className="btn-ghost-native h-9 px-3 text-sm">
            Aplicar
          </button>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {page > 1 ? (
          <>
            <Link href={buildPageHref(pathname, params, { page: "1" })} className={linkCls} aria-label="Primeira página">
              <ChevronsLeft className="h-4 w-4" aria-hidden />
            </Link>
            <Link
              href={buildPageHref(pathname, params, { page: String(page - 1) })}
              className={linkCls}
              aria-label="Página anterior"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Anterior</span>
            </Link>
          </>
        ) : (
          <span className={disabledCls} aria-disabled="true">
            <ChevronsLeft className="h-4 w-4" aria-hidden />
          </span>
        )}

        {windowPages.map((p) =>
          p === page ? (
            <span key={p} className={pageBtnActive} aria-current="page" aria-label={`Página atual ${p}`}>
              {p}
            </span>
          ) : (
            <Link key={p} href={buildPageHref(pathname, params, { page: String(p) })} className={linkCls} aria-label={`Página ${p}`}>
              {p}
            </Link>
          ),
        )}

        {page < pages ? (
          <>
            <Link
              href={buildPageHref(pathname, params, { page: String(page + 1) })}
              className={linkCls}
              aria-label="Próxima página"
            >
              <span className="hidden sm:inline">Próxima</span>
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href={buildPageHref(pathname, params, { page: String(pages) })} className={linkCls} aria-label="Última página">
              <ChevronsRight className="h-4 w-4" aria-hidden />
            </Link>
          </>
        ) : (
          <span className={disabledCls} aria-disabled="true">
            <ChevronsRight className="h-4 w-4" aria-hidden />
          </span>
        )}

        <span className="ml-2 text-sm text-zinc-400">
          Página {page} de {pages}
        </span>

        <form method="get" action={pathname} className="ml-2 flex items-end gap-1.5">
          <HiddenParams params={params} exclude={["page"]} />
          <div className="w-[104px]">
            <TextInput
              id="pagination-go-to"
              name="page"
              label="Ir para página"
              size="sm"
              inputMode="numeric"
              min={1}
              max={pages}
              placeholder={String(page)}
            />
          </div>
          <button type="submit" className="btn-ghost-native h-9 px-3 text-sm" aria-label="Ir para a página informada">
            Ir
          </button>
        </form>
      </div>
    </nav>
  );
}
