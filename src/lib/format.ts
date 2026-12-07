import type { Stage } from "@/db/schema";

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateOnly(value: Date | string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("pt-BR");
}

export function maskCpf(cpf: string | null | undefined): string {
  if (!cpf) return "—";
  const d = cpf.replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return cpf;
}

/* ------------------------------------------------------------ mascaras / CPF */

export const onlyDigits = (v: string): string => v.replace(/\D/g, "");

/** Valida CPF (11 digitos, nao todos iguais, digitos verificadores). */
export function isValidCpf(input: string): boolean {
  const d = onlyDigits(input);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const num = (i: number) => Number(d[i]);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += num(i) * (10 - i);
  let rest = (sum * 10) % 11;
  if (rest === 10) rest = 0;
  if (rest !== num(9)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += num(i) * (11 - i);
  rest = (sum * 10) % 11;
  if (rest === 10) rest = 0;
  return rest === num(10);
}

/** Mascara progressiva de CPF enquanto digita: 000.000.000-00 */
export function formatCpfInput(v: string): string {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Mascara progressiva de telefone BR enquanto digita: (00) 00000-0000 (com +55 se ja comecar com +) */
export function formatPhoneInput(v: string): string {
  const hasPlus = v.trim().startsWith("+");
  let d = onlyDigits(v);
  let prefix = "";
  if (hasPlus) {
    prefix = "+";
    // mantem DDI digitado; mascara o restante como BR
  } else if (d.length > 11 && d.startsWith("55")) {
    prefix = "+";
  }
  if (prefix === "+" && d.length > 2 && d.startsWith("55")) {
    const rest = d.slice(2).slice(0, 11);
    if (!rest) return "+55";
    if (rest.length <= 2) return `+55 ${rest}`;
    const dd = rest.slice(0, 2);
    const num = rest.slice(2);
    const split = num.length > 7 ? 5 : Math.max(0, num.length - 4);
    const full = split > 0 ? `${num.slice(0, split)}-${num.slice(split)}` : num;
    return `+55 (${dd}) ${full}`;
  }
  d = d.slice(0, 11);
  if (!d) return "";
  if (d.length <= 2) return `(${d}`;
  const dd = d.slice(0, 2);
  const num = d.slice(2);
  const split = num.length > 7 ? 5 : Math.max(0, num.length - 4);
  const full = split > 0 ? `${num.slice(0, split)}-${num.slice(split)}` : num;
  return `(${dd}) ${full}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export function stageLabel(stages: Stage[] | null | undefined, key: string): string {
  return stages?.find((s) => s.key === key)?.label ?? key;
}

export function stageColor(stages: Stage[] | null | undefined, key: string): string {
  return stages?.find((s) => s.key === key)?.color ?? "#71717a";
}

export function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
