"use client";

import { useActionState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { Save } from "lucide-react";
import type { Niche } from "@/db/schema";
import { createNicheAction, updateNicheAction, type FormState } from "@/app/actions";

const initialState: FormState = {};

export function NicheForm({ initial }: { initial?: Niche }) {
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(isEdit ? updateNicheAction : createNicheAction, initialState);

  const stagesText = initial?.stages?.length
    ? initial.stages.map((s) => `${s.key} | ${s.label}${s.color ? ` | ${s.color}` : ""}`).join("\n")
    : "novo | Novo | #2563eb\ncontato | Em contato | #d97706\nqualificado | Qualificado | #059669\nganho | Ganho | #16a34a\nperdido | Perdido | #dc2626";
  const customJson = initial ? JSON.stringify(initial.customFields ?? [], null, 2) : "";

  return (
    <form action={formAction} className="space-y-4">
      {isEdit && <input type="hidden" name="niche_id" value={initial!.id} />}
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
          <Label>Nome *</Label>
          <Input placeholder="iGaming" />
        </TextField>
        <TextField name="slug" defaultValue={initial?.slug ?? ""} fullWidth>
          <Label>Slug (vazio = gera do nome)</Label>
          <Input placeholder="igaming" />
        </TextField>
      </div>

      <div>
        <label className="field-label" htmlFor="niche_description">Descrição</label>
        <textarea id="niche_description" name="description" rows={2} defaultValue={initial?.description ?? ""} className="field-input" />
      </div>

      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <div>
          <label className="field-label" htmlFor="niche_color">Cor</label>
          <input id="niche_color" name="color" type="text" defaultValue={initial?.color ?? "#2563eb"} className="field-input font-mono" />
        </div>
        <label className="flex items-end gap-3 pb-2 text-sm">
          <input type="checkbox" name="is_active" value="true" defaultChecked={initial ? initial.isActive : true} className="h-4 w-4 accent-amber-400" />
          Nicho ativo
        </label>
      </div>

      <div>
        <label className="field-label" htmlFor="stages_text">Etapas do funil (uma por linha: chave | rótulo | cor)</label>
        <textarea id="stages_text" name="stages_text" rows={5} defaultValue={stagesText} className="field-input font-mono text-xs" />
      </div>

      <div>
        <label className="field-label" htmlFor="custom_fields_json">Campos customizáveis — JSON (metadata)</label>
        <textarea
          id="custom_fields_json"
          name="custom_fields_json"
          rows={5}
          defaultValue={customJson}
          className="field-input font-mono text-xs"
          placeholder={`[{"key":"player_id","label":"Player ID","type":"text"},{"key":"primeiro_deposito","label":"Primeiro depósito","type":"boolean"},{"key":"vip_tier","label":"VIP","type":"select","options":["bronze","silver","gold"]}]`}
        />
        <p className="mt-1 text-xs text-zinc-400">Tipos: text, number, boolean, date, select (com options).</p>
      </div>

      <Button type="submit" variant="primary" isDisabled={pending}>
        <Save className="h-4 w-4" aria-hidden />
        {pending ? "Salvando…" : isEdit ? "Salvar nicho" : "Criar nicho"}
      </Button>
    </form>
  );
}
