"use client";

import { useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { MAX_ICON_DATA_URI_BYTES } from "@/lib/admin-apps-domain";

const ACCEPTED_MIMES = ["image/png", "image/svg+xml"];

/**
 * Campo de ícone compartilhado (criar/editar aplicação): aceita URL,
 * data URI colado ou **upload de arquivo PNG/SVG ≤512 KB**. O arquivo vai
 * para POST /api/admin/apps/icon-upload, que valida pelos bytes e devolve
 * um data URI — aplicar de fato só acontece no salvamento do formulário.
 */
export function ApplicationIconField({
  id,
  label = "Ícone (URL, data URI ou upload)",
  value,
  onChange,
  error,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedNote, setUploadedNote] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploadError(null);
    setUploadedNote(null);

    const byExtension = /\.(png|svg)$/i.test(file.name);
    if (!ACCEPTED_MIMES.includes(file.type) && !byExtension) {
      setUploadError("Envie um arquivo PNG ou SVG.");
      return;
    }
    if (file.size === 0) {
      setUploadError("Arquivo vazio.");
      return;
    }
    if (file.size > MAX_ICON_DATA_URI_BYTES) {
      setUploadError(`Arquivo maior que 512 KB (${Math.round(file.size / 1024)} KB).`);
      return;
    }

    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/admin/apps/icon-upload", { method: "POST", body });
      const payload = await res.json().catch(() => null);
      if (!payload?.success) {
        setUploadError(payload?.error?.message ?? "Não foi possível enviar o ícone.");
        return;
      }
      onChange(payload.data.icon_url);
      setUploadedNote(
        `Ícone aplicado a partir de ${file.name} (${Math.round(file.size / 1024)} KB) — salve o formulário para persistir.`,
      );
    } catch {
      setUploadError("Falha de rede ao enviar o ícone. Tente novamente.");
    } finally {
      setUploading(false);
    }
  }

  const shownError = error ?? uploadError ?? undefined;
  const hasPreview = value.trim().length > 0 && !error;

  return (
    <div>
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <input
          id={id}
          className="field-input min-w-0 flex-1 font-mono text-xs"
          value={value}
          onChange={(e) => { onChange(e.target.value); setUploadedNote(null); }}
          placeholder="https://…/icone.png, data:image/… ou envie um arquivo"
          aria-invalid={Boolean(shownError)}
        />
        <button
          type="button"
          className="btn-ghost-native shrink-0 !min-h-11 !px-3 text-xs"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          aria-label="Enviar arquivo de ícone PNG ou SVG"
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Upload className="h-3.5 w-3.5" aria-hidden />
          )}
          {uploading ? "Enviando…" : "Enviar arquivo"}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/svg+xml,.png,.svg"
          className="sr-only"
          aria-label="Arquivo de ícone PNG ou SVG"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // permite re-selecionar o mesmo arquivo
            void handleFile(file);
          }}
        />
      </div>
      {shownError ? (
        <p className="mt-1.5 text-xs text-red-300">{shownError}</p>
      ) : uploadedNote ? (
        <p className="mt-1.5 text-xs text-emerald-300">{uploadedNote}</p>
      ) : (
        <p className="mt-1.5 text-xs text-zinc-500">
          PNG/SVG de até 512 KB por upload; URL de imagem ou data URI também são aceitos.
        </p>
      )}
      {hasPreview && (
        <div className="mt-2 flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
          <p className="text-xs text-zinc-400">Prévia do ícone atual.</p>
        </div>
      )}
    </div>
  );
}
