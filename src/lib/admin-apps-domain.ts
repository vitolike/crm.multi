import type { AppStatus, ApplicationFields } from "@/db/schema";

/**
 * Regras puras do módulo de edição de aplicações (sem banco, sem servidor):
 * snapshot, diff campo a campo, plano de rollback, optimistic locking e
 * validação de ícone. O serviço (admin-apps.ts) usa estas funções dentro de
 * transação; a UI e os schemas Zod compartilham as mesmas constantes.
 */

export const APP_STATUS_LABELS: Record<AppStatus, string> = {
  active: "Ativa",
  inactive: "Inativa",
  draft: "Rascunho",
};

export const APP_FIELD_LABELS: Record<keyof ApplicationFields, string> = {
  name: "Nome",
  description: "Descrição",
  version: "Versão",
  status: "Status",
  iconUrl: "Ícone",
  settings: "Configurações",
  metadata: "Metadados",
};

/** Ordem estável dos campos editáveis (diff/auditoria previsíveis). */
export const APPLICATION_FIELDS: (keyof ApplicationFields)[] = [
  "name",
  "description",
  "version",
  "status",
  "iconUrl",
  "settings",
  "metadata",
];

/** Semver oficial (x.y.z com pré-release/build opcionais). */
export const SEMVER_RE =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export const isSemver = (value: string): boolean => SEMVER_RE.test(value.trim());

/** Tamanho máximo decodificado para ícone em data URI (512 KB). */
export const MAX_ICON_DATA_URI_BYTES = 512 * 1024;

const ICON_URL_EXT_RE = /\.(png|svg|jpe?g|webp)$/i;
const ICON_DATA_URI_RE = /^data:image\/(png|svg\+xml|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/;

/** Bytes decodificados de um payload base64 (sem alocar o Buffer inteiro). */
export function base64DecodedBytes(payload: string): number {
  const clean = payload.replace(/\s/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(clean.length / 4) * 3 - padding);
}

/**
 * Valida o ícone: URL http(s) terminada em .png/.svg/.jpg/.jpeg/.webp ou
 * data URI de imagem (PNG/SVG/JPEG/WebP) com até 512 KB decodificados.
 * Nunca buscamos a URL no servidor (evita SSRF); a checagem é só de formato.
 * Retorna null quando válido, ou a mensagem de erro em português.
 */
export function validateIconValue(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const v = value.trim();
  if (v.length > 1_500_000) return "Ícone muito grande (máx. 512 KB).";

  const dataUri = ICON_DATA_URI_RE.exec(v);
  if (dataUri) {
    return base64DecodedBytes(dataUri[2]) <= MAX_ICON_DATA_URI_BYTES
      ? null
      : "Ícone muito grande (máx. 512 KB).";
  }
  if (v.startsWith("data:")) {
    return "Ícone embutido deve ser imagem PNG, SVG, JPEG ou WebP em base64.";
  }

  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return "Informe uma URL de imagem válida (http/https) ou deixe vazio.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "A URL do ícone deve começar com http:// ou https://.";
  }
  if (!ICON_URL_EXT_RE.test(url.pathname)) {
    return "A URL do ícone deve terminar em .png, .svg, .jpg, .jpeg ou .webp.";
  }
  return null;
}

export type IconUploadValidation =
  | { ok: true; mime: "image/png" | "image/svg+xml" }
  | { ok: false; status: 413 | 422; message: string };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Valida os BYTES de um upload de ícone (nunca confia no Content-Type
 * declarado): PNG é reconhecido pela assinatura binária; SVG precisa ser
 * texto com raiz `<svg>` e sem `<script>`/handlers `on*=` (defesa em
 * profundidade — o ícone só é renderizado via <img>, contexto inerte).
 * Teto de 512 KB decodificados, mesma regra do data URI.
 */
export function validateIconUploadBytes(bytes: Uint8Array): IconUploadValidation {
  if (bytes.length === 0) {
    return { ok: false, status: 422, message: "Arquivo vazio." };
  }
  if (bytes.length > MAX_ICON_DATA_URI_BYTES) {
    return {
      ok: false,
      status: 413,
      message: `Arquivo maior que 512 KB (${Math.round(bytes.length / 1024)} KB).`,
    };
  }

  const isPng =
    bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
  if (isPng) return { ok: true, mime: "image/png" };

  // SVG: inspeciona o início do arquivo como texto (UTF-8 tolerante).
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 65_536));
  const text = head.replace(/^\uFEFF/, "").trim();
  const looksLikeSvg =
    /^<\?xml[\s\S]*?>\s*(<!DOCTYPE\s+svg[^>]*>\s*)?<svg[\s>]/i.test(text) ||
    /^<!DOCTYPE\s+svg[\s\S]*?<svg[\s>]/i.test(text) ||
    /^<svg[\s>]/i.test(text);
  if (looksLikeSvg) {
    if (/<script[\s>]/i.test(text) || /\son\w+\s*=/i.test(text)) {
      return {
        ok: false,
        status: 422,
        message: "SVG rejeitado: scripts e handlers inline não são permitidos no ícone.",
      };
    }
    return { ok: true, mime: "image/svg+xml" };
  }

  return {
    ok: false,
    status: 422,
    message: "Envie uma imagem PNG ou SVG válida (a validação é pelo conteúdo do arquivo).",
  };
}

/** Normaliza qualquer registro editável para o formato canônico de snapshot. */
export function snapshotOf(fields: ApplicationFields): ApplicationFields {
  return {
    name: fields.name.trim(),
    description: fields.description?.trim() ? fields.description.trim() : null,
    version: fields.version.trim(),
    status: fields.status,
    iconUrl: fields.iconUrl?.trim() ? fields.iconUrl.trim() : null,
    settings: fields.settings ?? {},
    metadata: fields.metadata ?? {},
  };
}

export interface AppFieldChange {
  field: keyof ApplicationFields;
  oldValue: unknown;
  newValue: unknown;
}

/** Igualdade profunda estável para JSON (ordem de chaves irrelevante). */
export function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => jsonValuesEqual(item, b[i]))
    );
  }
  if (typeof a === "object") {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj).sort();
    const bKeys = Object.keys(bObj).sort();
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key, i) => key === bKeys[i] && jsonValuesEqual(aObj[key], bObj[key]))
    );
  }
  return false;
}

/** Diff campo a campo entre dois snapshots (apenas campos alterados). */
export function diffSnapshots(
  before: ApplicationFields,
  after: ApplicationFields,
): AppFieldChange[] {
  const a = snapshotOf(before);
  const b = snapshotOf(after);
  return APPLICATION_FIELDS.filter((field) => !jsonValuesEqual(a[field], b[field])).map(
    (field) => ({ field, oldValue: a[field], newValue: b[field] }),
  );
}

/**
 * Plano de rollback: campos do snapshot-alvo aplicados sobre o estado atual.
 * O rollback nunca sobrescreve histórico — o serviço grava o resultado como
 * uma NOVA versão apontando para a versão de origem.
 */
export function planRollback(
  current: ApplicationFields,
  targetSnapshot: ApplicationFields,
): { next: ApplicationFields; changes: AppFieldChange[] } {
  const next = snapshotOf(targetSnapshot);
  return { next, changes: diffSnapshots(current, next) };
}

/**
 * Optimistic locking: o cliente devolve o `updated_at` que viu ao carregar;
 * se o servidor já avançou, o salvamento é rejeitado (HTTP 409).
 */
export function isStaleUpdate(
  expectedUpdatedAt: string | Date | null | undefined,
  currentUpdatedAt: string | Date,
): boolean {
  if (expectedUpdatedAt === null || expectedUpdatedAt === undefined || expectedUpdatedAt === "") {
    return false;
  }
  const expected = new Date(expectedUpdatedAt).getTime();
  const current = new Date(currentUpdatedAt).getTime();
  if (Number.isNaN(expected) || Number.isNaN(current)) return true;
  return expected !== current;
}

/** Resumo legível das mudanças para `change_summary`/auditoria. */
export function summarizeChanges(changes: AppFieldChange[]): string {
  if (changes.length === 0) return "Sem alterações";
  return changes.map((c) => APP_FIELD_LABELS[c.field]).join(", ");
}

/**
 * Proteção CSRF das mutações: quando o navegador envia Origin, ele precisa
 * ser do mesmo host da requisição (chamadas same-origin sempre passam).
 */
export function isSameOriginRequest(
  origin: string | null | undefined,
  host: string | null | undefined,
): boolean {
  if (!origin) return true; // clientes não-navegador / same-origin sem Origin
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
