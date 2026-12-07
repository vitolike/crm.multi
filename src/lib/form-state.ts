import { AppError } from "./errors";

/**
 * Estado de formulário das Server Actions + conversão de erros.
 * Vive em lib (e não nos arquivos "use server") porque arquivos de Server
 * Actions só podem exportar funções async — um helper síncrono exportado
 * de `src/app/actions.ts` quebrava o build de produção.
 */
export interface FormState {
  error?: string;
  /** Erros por campo (primeiro erro de cada campo), para exibir sob o campo. */
  fieldErrors?: Record<string, string>;
}

export function errorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string }[] }).issues;
    return issues.map((i) => i.message).join(" ");
  }
  console.error("[action] erro:", err);
  return "Erro inesperado. Verifique os dados e tente novamente.";
}

/** Converte qualquer erro de action em FormState inline (nunca lança p/ error.tsx). */
export function formStateFromError(err: unknown): FormState {
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string; path?: (string | number)[] }[] }).issues;
    const fieldErrors: Record<string, string> = {};
    for (const issue of issues) {
      const field = issue.path?.[0] != null ? String(issue.path[0]) : "";
      if (field && !(field in fieldErrors)) fieldErrors[field] = issue.message;
    }
    return {
      error: issues.map((i) => i.message).join(" "),
      ...(Object.keys(fieldErrors).length ? { fieldErrors } : {}),
    };
  }
  return { error: errorMessage(err) };
}
