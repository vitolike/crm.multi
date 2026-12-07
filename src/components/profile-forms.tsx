"use client";

import { useActionState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { KeyRound, Save, UserRound } from "lucide-react";
import { changePasswordAction, updateProfileAction } from "@/app/auth-actions";
import type { FormState } from "@/lib/form-state";

const initialState: FormState = {};

function ErrorAlert({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <Alert status="danger">
      <AlertIndicator />
      <AlertContent>
        <AlertTitle>Não foi possível salvar</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </AlertContent>
    </Alert>
  );
}

export function ProfileNameForm({ name }: { name: string }) {
  const [state, formAction, pending] = useActionState(updateProfileAction, initialState);
  return (
    <form action={formAction} className="space-y-4">
      <ErrorAlert error={state.error} />
      <TextField name="name" defaultValue={name} isRequired fullWidth>
        <Label>Nome completo</Label>
        <Input placeholder="Seu nome" autoComplete="name" />
      </TextField>
      <Button type="submit" variant="primary" isDisabled={pending}>
        <Save className="h-4 w-4" aria-hidden />
        {pending ? "Salvando…" : "Salvar nome"}
      </Button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, initialState);
  return (
    <form action={formAction} className="space-y-4">
      <ErrorAlert error={state.error} />
      <TextField name="current_password" type="password" isRequired fullWidth>
        <Label>Senha atual</Label>
        <Input type="password" autoComplete="current-password" />
      </TextField>
      <TextField name="new_password" type="password" isRequired fullWidth>
        <Label>Nova senha (mín. 8 caracteres)</Label>
        <Input type="password" autoComplete="new-password" />
      </TextField>
      <TextField name="confirm_password" type="password" isRequired fullWidth>
        <Label>Confirmar nova senha</Label>
        <Input type="password" autoComplete="new-password" />
      </TextField>
      <Button type="submit" variant="primary" isDisabled={pending}>
        <KeyRound className="h-4 w-4" aria-hidden />
        {pending ? "Salvando…" : "Alterar senha"}
      </Button>
      <p className="flex items-center gap-1.5 text-xs text-zinc-500">
        <UserRound className="h-3.5 w-3.5" aria-hidden />
        A alteração vale para o próximo login; sua sessão atual continua ativa.
      </p>
    </form>
  );
}
