"use client";

import { useActionState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { Save } from "lucide-react";
import type { Company, Niche } from "@/db/schema";
import { createCompanyAction, updateCompanyAction, type FormState } from "@/app/actions";

const initialState: FormState = {};

interface CompanyFormProps {
  niches: Pick<Niche, "id" | "name">[];
  initial?: Company;
  initialNicheIds?: string[];
}

export function CompanyForm({ niches, initial, initialNicheIds = [] }: CompanyFormProps) {
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(isEdit ? updateCompanyAction : createCompanyAction, initialState);

  return (
    <form action={formAction} className="space-y-4">
      {isEdit && <input type="hidden" name="company_id" value={initial!.id} />}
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
        <TextField name="name" defaultValue={initial?.name ?? ""} isRequired fullWidth>
          <Label>Nome da empresa *</Label>
          <Input placeholder="Startz Ops" />
        </TextField>
        <TextField name="slug" defaultValue={initial?.slug ?? ""} fullWidth>
          <Label>Slug (vazio = gera do nome)</Label>
          <Input placeholder="startz-ops" />
        </TextField>
        <TextField name="legal_name" defaultValue={initial?.legalName ?? ""} fullWidth>
          <Label>Razão social</Label>
          <Input placeholder="Startz Operações LTDA" />
        </TextField>
        <TextField name="domain" defaultValue={initial?.domain ?? ""} fullWidth>
          <Label>Domínio</Label>
          <Input placeholder="startz.example" />
        </TextField>
      </div>

      <div>
        <label className="field-label" htmlFor="company_status">Status</label>
        <select id="company_status" name="status" className="field-input" defaultValue={initial?.status ?? "active"}>
          <option value="active">Ativa</option>
          <option value="paused">Pausada</option>
          <option value="ended">Encerrada</option>
        </select>
      </div>

      <fieldset>
        <legend className="field-label">Nichos da empresa</legend>
        {niches.length === 0 ? (
          <p className="text-sm text-zinc-400">Cadastre um nicho primeiro.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {niches.map((niche) => (
              <label key={niche.id} className="flex items-center gap-3 rounded-xl bg-zinc-800/50 px-3 py-2.5 text-sm">
                <input
                  type="checkbox"
                  name="niche_ids"
                  value={niche.id}
                  defaultChecked={initialNicheIds.includes(niche.id)}
                  className="h-4 w-4 accent-amber-400"
                />
                {niche.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <Button type="submit" variant="primary" isDisabled={pending}>
        <Save className="h-4 w-4" aria-hidden />
        {pending ? "Salvando…" : isEdit ? "Salvar empresa" : "Criar empresa"}
      </Button>
    </form>
  );
}
