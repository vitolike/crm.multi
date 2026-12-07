import { Spade } from "lucide-react";
import { LoginForm } from "@/components/login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : "/dashboard";

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400 text-zinc-950 shadow-[0_0_32px_rgb(227_179_65/0.3)]">
            <Spade className="h-7 w-7 fill-zinc-950" aria-hidden />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">CRM Multi</h1>
          <p className="mt-1 text-sm text-zinc-400">Acesso restrito à equipe · multi-nicho & multi-empresa</p>
        </div>

        <div className="card-panel p-6">
          <LoginForm next={next} />
        </div>

        <p className="mt-4 text-center text-xs text-zinc-500">
          Esqueceu a senha? Peça a um administrador para redefini-la em <span className="font-mono">Usuários</span>.
        </p>
      </div>
    </main>
  );
}
