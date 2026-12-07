"use client";

import { useEffect } from "react";
import { logoutAction } from "@/app/auth-actions";

/**
 * Sessao presente mas usuario inexistente/desativado no banco:
 * limpa o cookie e volta para o login.
 */
export function AutoLogout() {
  useEffect(() => {
    void logoutAction();
  }, []);
  return (
    <div className="flex min-h-dvh items-center justify-center text-sm text-zinc-400">
      Encerrando sessão…
    </div>
  );
}
