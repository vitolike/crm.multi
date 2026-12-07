"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";
import type { Stage } from "@/db/schema";
import { updateLeadStatusFormAction } from "@/app/actions";
import type { FormState } from "@/lib/form-state";

const initialState: FormState = {};

export function StatusForm({ leadId, currentStatus, stages }: { leadId: string; currentStatus: string; stages: Stage[] }) {
  const [state, formAction, pending] = useActionState(updateLeadStatusFormAction, initialState);
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="lead_id" value={leadId} />
      <label className="field-label" htmlFor="quick-status">Mover para a etapa</label>
      <div className="flex gap-2">
        <select id="quick-status" name="status" className="field-input" defaultValue={currentStatus}>
          {stages.map((s) => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
        <button type="submit" disabled={pending} className="btn-primary-native shrink-0">
          {pending ? "…" : (<>Mover <ArrowRight className="h-4 w-4" aria-hidden /></>)}
        </button>
      </div>
      {state.error && <p className="text-xs text-red-400">{state.error}</p>}
    </form>
  );
}
