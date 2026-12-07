"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, CheckCircle2, Loader2, X } from "lucide-react";
import { APP_STATUS_LABELS } from "@/lib/admin-apps-domain";
import type { AppStatus } from "@/db/schema";

/**
 * Ativa/desativa uma aplicação a partir da listagem (PATCH .../status).
 * Pede confirmação antes de aplicar e mostra o feedback da API inline.
 */
export function ApplicationStatusToggle({
  id,
  name,
  status,
  updatedAt,
}: {
  id: string;
  name: string;
  status: AppStatus;
  updatedAt: string;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState<AppStatus>(status);
  const [expectedAt, setExpectedAt] = useState(updatedAt);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const target: AppStatus = current === "active" ? "inactive" : "active";
  const actionLabel = target === "active" ? "Ativar" : "Desativar";

  async function apply() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/apps/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: target, expected_updated_at: expectedAt }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        setFeedback({
          ok: false,
          text:
            res.status === 409
              ? "Conflito: outra pessoa alterou esta aplicação. Recarregue a página."
              : (payload?.error?.message ?? "Não foi possível atualizar o status."),
        });
        return;
      }
      setCurrent(payload.data.status);
      setExpectedAt(payload.data.updated_at);
      setFeedback({ ok: true, text: payload.message ?? `Status: ${APP_STATUS_LABELS[target]}` });
      router.refresh();
    } catch {
      setFeedback({ ok: false, text: "Falha de rede. Tente novamente." });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={
          target === "active"
            ? "btn-primary-native !min-h-9 !px-3 text-xs"
            : "btn-ghost-native !min-h-9 !px-3 text-xs text-red-300"
        }
        aria-label={`${actionLabel} ${name}`}
      >
        {target === "active" ? (
          <>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Ativar
          </>
        ) : (
          <>
            <Ban className="h-3.5 w-3.5" aria-hidden /> Desativar
          </>
        )}
      </button>
      {feedback && (
        <span className={`max-w-56 text-right text-[11px] ${feedback.ok ? "text-sky-300" : "text-red-300"}`} role="status">
          {feedback.text}
        </span>
      )}

      {confirming && (
        <span
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Confirmar ${actionLabel.toLowerCase()} aplicação`}
          onClick={() => !busy && setConfirming(false)}
        >
          <span
            className="card-panel block w-full max-w-sm p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="flex items-start justify-between gap-3">
              <strong className="text-sm text-zinc-50">
                {actionLabel} “{name}”?
              </strong>
              <button
                type="button"
                className="text-zinc-400 hover:text-zinc-100"
                onClick={() => setConfirming(false)}
                aria-label="Fechar"
                disabled={busy}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </span>
            <span className="mt-2 block text-sm text-zinc-400">
              O status passará de <strong className="text-zinc-200">{APP_STATUS_LABELS[current]}</strong>{" "}
              para <strong className="text-zinc-200">{APP_STATUS_LABELS[target]}</strong>. A mudança entra no histórico e na auditoria.
            </span>
            <span className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost-native !min-h-9 !px-3 text-xs" onClick={() => setConfirming(false)} disabled={busy}>
                Cancelar
              </button>
              <button type="button" className="btn-primary-native !min-h-9 !px-3 text-xs" onClick={apply} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                Confirmar
              </button>
            </span>
          </span>
        </span>
      )}
    </span>
  );
}
