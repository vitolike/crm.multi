"use client";

import { useState } from "react";

/** Form simples (server action) com confirmacao opcional antes de enviar. */
export function CampaignActionForm({
  action,
  campaignId,
  confirmText,
  submitLabel,
  className = "btn-primary-native",
  extraFields,
}: {
  action: (fd: FormData) => Promise<void>;
  campaignId: string;
  confirmText?: string;
  submitLabel: string;
  className?: string;
  extraFields?: React.ReactNode;
}) {
  const [pending, setPending] = useState(false);
  return (
    <form
      action={async (fd) => {
        if (confirmText && !window.confirm(confirmText)) return;
        setPending(true);
        try {
          await action(fd);
        } finally {
          setPending(false);
        }
      }}
      className="contents"
    >
      <input type="hidden" name="campaign_id" value={campaignId} />
      {extraFields}
      <button type="submit" className={className} disabled={pending}>
        {pending ? "Processando…" : submitLabel}
      </button>
    </form>
  );
}

/** Form de agendamento (data/hora + botao) para a tela de detalhe. */
export function ScheduleCampaignForm({
  action,
  campaignId,
  defaultValue,
}: {
  action: (fd: FormData) => Promise<void>;
  campaignId: string;
  defaultValue?: string;
}) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <div>
        <label className="field-label" htmlFor="schedule_at">
          Agendar para
        </label>
        <input
          id="schedule_at"
          name="scheduled_at"
          type="datetime-local"
          required
          defaultValue={defaultValue ?? ""}
          className="field-input w-auto"
        />
      </div>
      <button type="submit" className="btn-ghost-native">
        Agendar
      </button>
    </form>
  );
}
