"use client";

import { useActionState } from "react";
import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle, Button, Input, Label, TextField } from "@heroui/react";
import { LogIn } from "lucide-react";
import { loginAction } from "@/app/auth-actions";
import type { FormState } from "@/lib/form-state";

const initialState: FormState = {};

export function LoginForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      {state.error && (
        <Alert status="danger">
          <AlertIndicator />
          <AlertContent>
            <AlertTitle>Não foi possível entrar</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </AlertContent>
        </Alert>
      )}
      <TextField name="email" type="email" isRequired fullWidth>
        <Label>E-mail</Label>
        <Input type="email" placeholder="voce@empresa.com" autoComplete="username" />
      </TextField>
      <TextField name="password" type="password" isRequired fullWidth>
        <Label>Senha</Label>
        <Input type="password" placeholder="Sua senha" autoComplete="current-password" />
      </TextField>
      <Button type="submit" variant="primary" size="lg" fullWidth isDisabled={pending}>
        <LogIn className="h-4 w-4" aria-hidden />
        {pending ? "Entrando…" : "Entrar"}
      </Button>
    </form>
  );
}
