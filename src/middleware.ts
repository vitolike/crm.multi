import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session-token";

/**
 * Protege o painel web: sem sessao valida, tudo redireciona para /login.
 * /api/v1 continua autenticada por API Key (fora do matcher) e /api/auth e
 * publica (login/logout). Rotas de administracao exigem papel admin.
 */
function nextWithPathname(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  // Correlação de observabilidade: propaga o x-request-id do cliente ou gera
  // um novo — rotas e server actions o leem para ligar logs/auditoria.
  if (!requestHeaders.get("x-request-id")) {
    requestHeaders.set("x-request-id", crypto.randomUUID());
  }
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const payload = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);

  if (!payload) {
    if (pathname === "/login") return nextWithPathname(request);
    const loginUrl = new URL("/login", request.url);
    const next = `${pathname}${search}`;
    if (next !== "/" && next !== "/dashboard") loginUrl.searchParams.set("next", next);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === "/login") {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (
    (pathname.startsWith("/settings/users") ||
      pathname.startsWith("/admin/apps") ||
      pathname.startsWith("/admin/audit")) &&
    payload.role !== "admin"
  ) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return nextWithPathname(request);
}

export const config = {
  // /api/admin e /api/wizard-events ficam fora do matcher: suas rotas respondem
  // 401 em JSON (auth própria), em vez de redirect para /login.
  matcher: ["/((?!api/v1|api/admin|api/wizard-events|api/auth|_next/static|_next/image|favicon.ico).*)"],
};
