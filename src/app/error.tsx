"use client";

import Link from "next/link";
import { Button } from "@heroui/react";
import { TriangleAlert } from "lucide-react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <TriangleAlert className="mx-auto h-10 w-10 text-amber-300" aria-hidden />
      <h1 className="mt-3 text-xl font-bold text-zinc-50">Algo deu errado</h1>
      <p className="mt-2 text-sm text-zinc-300">
        {error.message || "Erro inesperado ao carregar esta tela. Verifique a conexão com o banco (DATABASE_URL / db:migrate) e tente novamente."}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Button variant="primary" onPress={reset}>
          Tentar de novo
        </Button>
        <Link href="/dashboard" className="btn-ghost-native">
          Ir para o dashboard
        </Link>
      </div>
    </div>
  );
}
