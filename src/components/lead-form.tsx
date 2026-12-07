"use client";

import { useActionState, useMemo, useState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { Save, Shapes } from "lucide-react";
import type { Company, CustomField, Lead, Niche } from "@/db/schema";
import { createLeadAction, updateLeadAction, type FormState } from "@/app/actions";
import { formatMetadataValue } from "@/lib/format";

interface LeadFormProps {
  companies: Pick<Company, "id" | "name">[];
  niches: Pick<Niche, "id" | "name" | "stages" | "customFields">[];
  initial?: Lead;
  defaultCompanyId?: string;
  defaultNicheId?: string;
}

const initialState: FormState = {};

export function LeadForm({ companies, niches, initial, defaultCompanyId, defaultNicheId }: LeadFormProps) {
  const isEdit = Boolean(initial);
  const action = isEdit ? updateLeadAction : createLeadAction;
  const [state, formAction, pending] = useActionState(action, initialState);

  const [companyId, setCompanyId] = useState(initial?.companyId ?? defaultCompanyId ?? companies[0]?.id ?? "");
  const [nicheId, setNicheId] = useState(initial?.nicheId ?? defaultNicheId ?? niches[0]?.id ?? "");

  const niche = useMemo(() => niches.find((n) => n.id === nicheId), [niches, nicheId]);
  const stages = niche?.stages?.length ? niche.stages : [];
  const customFields: CustomField[] = niche?.customFields ?? [];

  return (
    <form action={formAction} className="space-y-6">
      {isEdit && <input type="hidden" name="lead_id" value={initial!.id} />}

      {state.error && (
        <Alert status="danger">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível salvar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="field-label" htmlFor="company_id">Empresa *</label>
          <select
            id="company_id"
            name="company_id"
            required
            className="field-input"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
          >
            <option value="" disabled>Selecione…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="niche_id">Nicho *</label>
          <select
            id="niche_id"
            name="niche_id"
            required
            className="field-input"
            value={nicheId}
            onChange={(e) => setNicheId(e.target.value)}
          >
            <option value="" disabled>Selecione…</option>
            {niches.map((n) => (
              <option key={n.id} value={n.id}>{n.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="name" defaultValue={initial?.name ?? ""} isRequired fullWidth>
          <Label>Nome completo *</Label>
          <Input placeholder="Nome do lead / player" />
        </TextField>
        <TextField name="email" type="email" defaultValue={initial?.email ?? ""} fullWidth>
          <Label>E-mail</Label>
          <Input placeholder="nome@exemplo.com" type="email" />
        </TextField>
        <TextField name="phone" defaultValue={initial?.phone ?? ""} fullWidth>
          <Label>Telefone / WhatsApp</Label>
          <Input placeholder="+55 11 99999-0000" />
        </TextField>
        <TextField name="cpf" defaultValue={initial?.cpf ?? ""} fullWidth>
          <Label>CPF (deduplicação)</Label>
          <Input placeholder="00000000000" inputMode="numeric" />
        </TextField>
        <TextField name="document" defaultValue={initial?.document ?? ""} fullWidth>
          <Label>Documento (alternativo)</Label>
          <Input placeholder="RG, passaporte, ID do jogador…" />
        </TextField>
        <div className="grid grid-cols-2 gap-4">
          <TextField name="source" defaultValue={initial?.source ?? "manual"} fullWidth>
            <Label>Origem</Label>
            <Input placeholder="manual, api, landing…" />
          </TextField>
          <div>
            <label className="field-label" htmlFor="score">Score (0–100)</label>
            <input
              id="score"
              name="score"
              type="number"
              min={0}
              max={100}
              defaultValue={initial?.score ?? 0}
              className="field-input"
            />
          </div>
        </div>
        <div>
          <label className="field-label" htmlFor="status">Etapa no funil</label>
          <select id="status" name="status" className="field-input" defaultValue={initial?.status ?? ""}>
            {!isEdit && <option value="">(primeira etapa do nicho)</option>}
            {stages.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        </div>
        <TextField name="assigned_to" defaultValue={initial?.assignedTo ?? ""} fullWidth>
          <Label>Responsável</Label>
          <Input placeholder="operador@empresa.com" />
        </TextField>
      </div>

      {customFields.length > 0 && (
        <fieldset className="rounded-2xl border border-dashed border-zinc-700 p-4">
          <legend className="px-2 text-xs font-bold tracking-wide text-zinc-400 uppercase">
            <Shapes className="mr-1.5 inline h-3.5 w-3.5 -translate-y-px text-amber-300" aria-hidden />
            Campos do nicho {niche?.name}
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {customFields.map((field) => {
              const current = initial?.metadata?.[field.key];
              if (field.type === "boolean") {
                return (
                  <label key={field.key} className="flex items-center gap-3 rounded-xl bg-zinc-800/50 px-3 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      name={`metadata_${field.key}`}
                      value="true"
                      defaultChecked={current === true}
                      className="h-4 w-4 accent-amber-400"
                    />
                    <span>
                      {field.label}
                      {field.required ? " *" : ""}
                    </span>
                  </label>
                );
              }
              if (field.type === "select") {
                return (
                  <div key={field.key}>
                    <label className="field-label" htmlFor={`mf_${field.key}`}>{field.label}</label>
                    <select
                      id={`mf_${field.key}`}
                      name={`metadata_${field.key}`}
                      className="field-input"
                      defaultValue={typeof current === "string" ? current : ""}
                    >
                      <option value="">—</option>
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                );
              }
              return (
                <div key={field.key}>
                  <label className="field-label" htmlFor={`mf_${field.key}`}>{field.label}</label>
                  <input
                    id={`mf_${field.key}`}
                    name={`metadata_${field.key}`}
                    type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                    step={field.type === "number" ? "any" : undefined}
                    required={field.required}
                    defaultValue={current === undefined || current === null ? "" : formatMetadataValue(current) === "—" ? "" : String(current)}
                    className="field-input"
                    placeholder={field.key}
                  />
                </div>
              );
            })}
          </div>
        </fieldset>
      )}

      <div>
        <label className="field-label" htmlFor="notes">Observações</label>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          defaultValue={initial?.notes ?? ""}
          className="field-input"
          placeholder="Contexto, próxima ação, preferências do player…"
        />
      </div>

      <p className="text-xs text-zinc-400">
        Deduplicação: se já existir lead nesta empresa com o mesmo CPF, e-mail ou documento,
        ele será atualizado em vez de duplicado. Campos específicos do nicho são salvos em
        <span className="font-mono"> metadata</span> (JSONB).
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" isDisabled={pending}>
          <Save className="h-4 w-4" aria-hidden />
          {pending ? "Salvando…" : isEdit ? "Salvar alterações" : "Criar lead"}
        </Button>
        <a href={isEdit ? `/leads/${initial!.id}` : "/leads"} className="btn-ghost-native">
          Cancelar
        </a>
      </div>
    </form>
  );
}
