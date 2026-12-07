"use client";

import { useActionState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { UserPlus } from "lucide-react";
import { createUserAction } from "@/app/auth-actions";
import type { FormState } from "@/app/actions";

const initialState: FormState = {};

export function UserCreateForm({ companies }: { companies: { id: string; name: string }[] }) {
  const [state, formAction, pending] = useActionState(createUserAction, initialState);
  return (
    <form action={formAction} className="space-y-4">
      {state.error && (
        <Alert status="danger">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível criar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="name" isRequired fullWidth>
          <Label>Nome completo *</Label>
          <Input placeholder="Nome da pessoa" autoComplete="off" />
        </TextField>
        <TextField name="email" type="email" isRequired fullWidth>
          <Label>E-mail (login) *</Label>
          <Input type="email" placeholder="pessoa@empresa.com" autoComplete="off" />
        </TextField>
        <TextField name="password" type="password" isRequired fullWidth>
          <Label>Senha inicial *</Label>
          <Input type="password" placeholder="Mínimo 8 caracteres" autoComplete="new-password" />
        </TextField>
        <div>
          <label className="field-label" htmlFor="new-user-role">Perfil *</label>
          <select id="new-user-role" name="role" className="field-input" defaultValue="operator">
            <option value="admin">Administrador — acesso total</option>
            <option value="operator">Operador — leads e pipeline</option>
            <option value="viewer">Visualizador — somente leitura</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="field-label" htmlFor="new-user-company">Empresa (opcional)</label>
          <select id="new-user-company" name="company_id" className="field-input" defaultValue="">
            <option value="">Todas as empresas</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-zinc-500">
            Se uma empresa for escolhida, este usuário só enxerga leads dela.
          </p>
        </div>
      </div>
      <Button type="submit" variant="primary" isDisabled={pending}>
        <UserPlus className="h-4 w-4" aria-hidden />
        {pending ? "Criando…" : "Criar usuário"}
      </Button>
    </form>
  );
}
