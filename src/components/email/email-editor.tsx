"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  ImagePlus,
  Loader2,
  Monitor,
  Redo2,
  Smartphone,
  Trash2,
  Undo2,
} from "lucide-react";
import { createBlock, EMAIL_BLOCK_LABELS, newBlockId, type BlockAlign, type EmailBlock, type EmailBlockType, type EmailDocument } from "@/lib/email/blocks";
import { compileEmailHtml } from "@/lib/email/compile";

export interface EmailEditorProviderOption {
  id: string;
  label: string;
  configured: boolean;
}

export interface EmailEditorProps {
  /** Obrigatório quando usado em edição (salva via API). Opcional em modo rascunho (salva via onSave). */
  campaignId?: string;
  campaignName: string;
  initialDocument: EmailDocument;
  initialSubject: string;
  initialPreheader: string;
  initialSettings: { provider?: string | null; from_email?: string | null; from_name?: string | null; reply_to?: string | null };
  providers: EmailEditorProviderOption[];
  /** Modo rascunho (criação de campanha): chamado com os dados finais em vez de chamar a API. */
  onSaveDraft?: (data: {
    document: EmailDocument;
    subject: string;
    preheader: string | null;
    provider: string | null;
    from_email: string | undefined;
    from_name: string | undefined;
    reply_to: string | undefined;
  }) => void | Promise<void>;
}

const PALETTE: EmailBlockType[] = ["heading", "text", "image", "button", "divider", "spacer"];

const VARIABLES = ["{{nome}}", "{{primeiro_nome}}", "{{email}}", "{{empresa}}", "{{nicho}}", "{{score}}"];

const BLOCK_ICON_LABEL: Record<EmailBlockType, string> = {
  heading: "Título",
  text: "Texto",
  image: "Imagem",
  button: "Botão",
  divider: "Divisor",
  spacer: "Espaçador",
};

function clone(doc: EmailDocument): EmailDocument {
  return JSON.parse(JSON.stringify(doc)) as EmailDocument;
}

export function EmailEditor(props: EmailEditorProps) {
  const [doc, setDoc] = useState<EmailDocument>(() => clone(props.initialDocument));
  const [selectedId, setSelectedId] = useState<string | null>(props.initialDocument.blocks[0]?.id ?? null);
  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [previewMode, setPreviewMode] = useState<"edit" | "desktop" | "mobile">("edit");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [subject, setSubject] = useState(props.initialSubject);
  const [preheader, setPreheader] = useState(props.initialPreheader);
  const [provider, setProvider] = useState(props.initialSettings.provider ?? "");
  const [fromEmail, setFromEmail] = useState(props.initialSettings.from_email ?? "");
  const [fromName, setFromName] = useState(props.initialSettings.from_name ?? "");
  const [replyTo, setReplyTo] = useState(props.initialSettings.reply_to ?? "");
  const [saveState, setSaveState] = useState<{ kind: "idle" | "saving" | "saved" | "error"; message?: string }>({ kind: "idle" });
  const [testTo, setTestTo] = useState("");
  const [testState, setTestState] = useState<{ kind: "idle" | "sending" | "done" | "error"; message?: string }>({ kind: "idle" });
  const [uploadState, setUploadState] = useState<{ blockId: string; kind: "uploading" | "error"; message?: string } | null>(null);
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const storageReadRef = useRef(false);

  /* Ao abrir o editor de uma campanha já criada, aplica o rascunho deixado pelo wizard de criação. */
  useEffect(() => {
    if (!props.campaignId || storageReadRef.current) return;
    storageReadRef.current = true;
    const keys = [`crm-multi:email-draft:${props.campaignId}`, "crm-multi:email-draft"];
    for (const key of keys) {
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        setDoc(parsed.document ?? props.initialDocument);
        setSubject(parsed.subject ?? props.initialSubject);
        setPreheader(parsed.preheader ?? props.initialPreheader);
        setProvider(parsed.settings?.provider ?? props.initialSettings.provider ?? "");
        setFromEmail(parsed.settings?.from_email ?? props.initialSettings.from_email ?? "");
        setFromName(parsed.settings?.from_name ?? props.initialSettings.from_name ?? "");
        setReplyTo(parsed.settings?.reply_to ?? props.initialSettings.reply_to ?? "");
        sessionStorage.removeItem(key);
        if (key !== `crm-multi:email-draft:${props.campaignId}`) {
          sessionStorage.removeItem(`crm-multi:email-draft:${props.campaignId}`);
        }
        break;
      } catch {
        // ignora parse erro
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.campaignId]);

  const selected = doc.blocks.find((b) => b.id === selectedId) ?? null;
  const compiledHtml = useMemo(() => compileEmailHtml(doc, { title: subject }), [doc, subject]);
  const canUndo = past.length > 0;
  const canRedo = future.length > 0;

  /** Aplica um novo documento registrando undo (exceto quando quem chama já empilhou). */
  function commit(next: EmailDocument) {
    setPast((p) => [...p.slice(-49), JSON.stringify(doc)]);
    setFuture([]);
    setDoc(next);
  }

  function undo() {
    if (!canUndo) return;
    const prev = past[past.length - 1];
    setFuture((f) => [...f, JSON.stringify(doc)]);
    setPast((p) => p.slice(0, -1));
    setDoc(JSON.parse(prev) as EmailDocument);
  }

  function redo() {
    if (!canRedo) return;
    const next = future[future.length - 1];
    setPast((p) => [...p, JSON.stringify(doc)]);
    setFuture((f) => f.slice(0, -1));
    setDoc(JSON.parse(next) as EmailDocument);
  }

  function updateBlock(id: string, patch: Partial<EmailBlock>) {
    const next = clone(doc);
    const block = next.blocks.find((b) => b.id === id);
    if (!block) return;
    Object.assign(block, patch);
    commit(next);
  }

  function addBlock(type: EmailBlockType, atIndex?: number) {
    const next = clone(doc);
    const block = createBlock(type);
    const idx = atIndex == null ? next.blocks.length : Math.min(atIndex, next.blocks.length);
    next.blocks.splice(idx, 0, block);
    commit(next);
    setSelectedId(block.id);
  }

  function duplicateBlock(id: string) {
    const idx = doc.blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const next = clone(doc);
    const copy = { ...next.blocks[idx], id: newBlockId() } as EmailBlock;
    next.blocks.splice(idx + 1, 0, copy);
    commit(next);
    setSelectedId(copy.id);
  }

  function removeBlock(id: string) {
    if (doc.blocks.length <= 1) return;
    const next = clone(doc);
    next.blocks = next.blocks.filter((b) => b.id !== id);
    commit(next);
    setSelectedId(next.blocks[0]?.id ?? null);
  }

  function moveBlock(id: string, dir: -1 | 1) {
    const idx = doc.blocks.findIndex((b) => b.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= doc.blocks.length) return;
    const next = clone(doc);
    const [moved] = next.blocks.splice(idx, 1);
    next.blocks.splice(target, 0, moved);
    commit(next);
  }

  function handleDropOnIndex(index: number) {
    setDropIndex(null);
    if (draggingId) {
      const from = doc.blocks.findIndex((b) => b.id === draggingId);
      if (from < 0) return;
      const next = clone(doc);
      const [moved] = next.blocks.splice(from, 1);
      const to = index > from ? index - 1 : index;
      next.blocks.splice(Math.max(0, Math.min(to, next.blocks.length)), 0, moved);
      commit(next);
      setSelectedId(draggingId);
      setDraggingId(null);
      return;
    }
    const paletteType = dragPaletteRef.current;
    if (paletteType) {
      addBlock(paletteType, index);
      dragPaletteRef.current = null;
    }
  }

  const dragPaletteRef = useRef<EmailBlockType | null>(null);

  async function uploadImage(blockId: string, file: File) {
    setUploadState({ blockId, kind: "uploading" });
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/v1/campaigns/uploads", { method: "POST", body: fd });
      const json = (await res.json().catch(() => null)) as { success?: boolean; data?: { url?: string }; error?: { message?: string } } | null;
      if (!res.ok || !json?.success || !json.data?.url) {
        throw new Error(json?.error?.message ?? "Falha no upload da imagem.");
      }
      updateBlock(blockId, { src: json.data.url } as Partial<EmailBlock>);
      setUploadState(null);
    } catch (err) {
      const e = err as Error;
      setUploadState({ blockId, kind: "error", message: e.message ?? "Falha no upload." });
    }
  }

  async function save() {
    if (!subject.trim()) {
      setSaveState({ kind: "error", message: "Informe o assunto do e-mail." });
      return;
    }
    const payload = {
      document: doc,
      subject: subject.trim(),
      preheader: preheader.trim() || null,
      provider: provider || null,
      from_email: fromEmail.trim() || undefined,
      from_name: fromName.trim() || undefined,
      reply_to: replyTo.trim() || undefined,
    };

    // Modo rascunho (criação de campanha): não há campaignId ainda.
    // Salva localmente e avisa o pai via onSaveDraft.
    if (!props.campaignId) {
      if (!props.onSaveDraft) {
        setSaveState({ kind: "error", message: "Configure um callback para salvar o rascunho." });
        return;
      }
      setSaveState({ kind: "saving" });
      try {
        await props.onSaveDraft(payload);
        setSaveState({ kind: "saved", message: "Rascunho de e-mail salvo localmente." });
      } catch (err) {
        const e = err as Error;
        setSaveState({ kind: "error", message: e.message ?? "Falha ao salvar rascunho." });
      }
      return;
    }

    setSaveState({ kind: "saving" });
    try {
      const res = await fetch(`/api/v1/campaigns/${props.campaignId}/email`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string }; message?: string } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error?.message ?? "Falha ao salvar.");
      setSaveState({ kind: "saved", message: "Documento e HTML compilado salvos." });
    } catch (err) {
      const e = err as Error;
      setSaveState({ kind: "error", message: e.message ?? "Falha ao salvar." });
    }
  }

  async function sendTest() {
    if (!props.campaignId) {
      setTestState({ kind: "error", message: "Salve a campanha como rascunho antes de enviar o e-mail de teste." });
      return;
    }
    const to = testTo.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setTestState({ kind: "error", message: "Informe um e-mail válido para o teste." });
      return;
    }
    setTestState({ kind: "sending" });
    try {
      const res = await fetch(`/api/v1/campaigns/${props.campaignId}/email/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, document: doc, subject: subject.trim() || undefined }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; data?: { simulated?: boolean; provider?: string; error?: string | null }; error?: { message?: string } } | null;
      if (!json?.success) throw new Error(json?.error?.message ?? "Falha no envio de teste.");
      if (json.data && json.data.error) throw new Error(json.data.error);
      setTestState({
        kind: "done",
        message: json.data?.simulated ? "Teste simulado (sem provedor conectado — conecte SMTP/Resend em Integrações)." : `Teste enviado via ${json.data?.provider ?? "provedor"}.`,
      });
    } catch (err) {
      const e = err as Error;
      setTestState({ kind: "error", message: e.message ?? "Falha no envio de teste." });
    }
  }

  const alignButtons = (value: BlockAlign, onChange: (a: BlockAlign) => void) => (
    <div className="flex gap-1" role="group" aria-label="Alinhamento">
      {([
        ["left", AlignLeft],
        ["center", AlignCenter],
        ["right", AlignRight],
      ] as const).map(([align, Icon]) => (
        <button
          key={align}
          type="button"
          aria-label={`Alinhar ${align}`}
          aria-pressed={value === align}
          onClick={() => onChange(align)}
          className={`rounded-lg border p-1.5 ${value === align ? "border-blue-400/50 bg-blue-400/15 text-blue-200" : "border-white/10 text-zinc-400 hover:bg-white/[0.06]"}`}
        >
          <Icon className="h-4 w-4" aria-hidden />
        </button>
      ))}
    </div>
  );

  const insertVariable = (blockId: string, field: "text" | "label", token: string) => {
    const block = doc.blocks.find((b) => b.id === blockId);
    if (!block || !(field in block)) return;
    const current = String((block as unknown as Record<string, unknown>)[field] ?? "");
    updateBlock(blockId, { [field]: current.endsWith(" ") || current === "" ? `${current}${token} ` : `${current} ${token} ` } as Partial<EmailBlock>);
  };

  const variableChips = (blockId: string, field: "text" | "label") => (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="text-[11px] text-zinc-500">Variáveis:</span>
      {VARIABLES.map((v) => (
        <button key={v} type="button" onClick={() => insertVariable(blockId, field, v)} className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-blue-200 hover:bg-white/[0.12]">
          {v}
        </button>
      ))}
    </div>
  );

  const renderBlockPreview = (block: EmailBlock) => {
    switch (block.type) {
      case "heading":
        return <p style={{ color: block.color, fontSize: Math.min(block.fontSize, 30), textAlign: block.align }} className="font-bold break-words">{block.text || "Título"}</p>;
      case "text":
        return (
          <div style={{ color: block.color, fontSize: block.fontSize, textAlign: block.align }} className="whitespace-pre-wrap break-words">
            {block.text || <span className="text-zinc-500">Texto…</span>}
          </div>
        );
      case "image":
        return block.src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={block.src} alt={block.alt} className="max-h-48 w-auto rounded-lg object-contain" style={{ width: `${block.widthPct}%`, marginInline: block.align === "center" ? "auto" : undefined, marginLeft: block.align === "right" ? "auto" : undefined, marginRight: block.align === "left" ? "auto" : undefined }} />
        ) : (
          <p className="rounded-lg border border-dashed border-zinc-600 py-6 text-center text-sm text-zinc-500">Sem imagem — faça upload ou cole a URL nas propriedades.</p>
        );
      case "button":
        return (
          <div style={{ textAlign: block.align }}>
            <span className="inline-block px-6 py-2.5 text-sm font-bold" style={{ background: block.backgroundColor, color: block.textColor, borderRadius: block.borderRadius }}>{block.label || "Botão"}</span>
          </div>
        );
      case "divider":
        return <hr style={{ borderColor: block.color, borderTopWidth: block.thickness, width: `${block.widthPct}%`, marginInline: block.align === "center" ? "auto" : undefined, marginLeft: block.align === "right" ? "auto" : undefined, marginRight: block.align === "left" ? "auto" : undefined }} />;
      case "spacer":
        return <div style={{ height: Math.min(block.height, 64) }} className="rounded bg-white/[0.03] text-center text-[10px] leading-5 text-zinc-600">espaçador {block.height}px</div>;
    }
  };

  const renderProperties = () => {
    if (!selected) return <p className="text-sm text-zinc-400">Selecione um bloco para editar as propriedades.</p>;
    const b = selected;
    switch (b.type) {
      case "heading":
        return (
          <div className="space-y-3">
            <div>
              <label className="field-label" htmlFor="blk-text">Texto</label>
              <textarea id="blk-text" rows={2} className="field-input" value={b.text} onChange={(e) => updateBlock(b.id, { text: e.target.value })} />
              {variableChips(b.id, "text")}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="blk-size">Fonte (px)</label>
                <input id="blk-size" type="number" min={10} max={64} className="field-input" value={b.fontSize} onChange={(e) => updateBlock(b.id, { fontSize: Number(e.target.value) || 24 })} />
              </div>
              <div>
                <label className="field-label" htmlFor="blk-color">Cor</label>
                <input id="blk-color" type="color" className="field-input h-10 p-1" value={b.color} onChange={(e) => updateBlock(b.id, { color: e.target.value })} />
              </div>
            </div>
            {alignButtons(b.align, (align) => updateBlock(b.id, { align }))}
          </div>
        );
      case "text":
        return (
          <div className="space-y-3">
            <div>
              <label className="field-label" htmlFor="blk-text">Conteúdo</label>
              <textarea id="blk-text" rows={6} className="field-input" value={b.text} onChange={(e) => updateBlock(b.id, { text: e.target.value })} />
              {variableChips(b.id, "text")}
              <p className="mt-1 text-[11px] text-zinc-500">Linhas em branco viram parágrafos no e-mail.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="blk-size">Fonte (px)</label>
                <input id="blk-size" type="number" min={10} max={32} className="field-input" value={b.fontSize} onChange={(e) => updateBlock(b.id, { fontSize: Number(e.target.value) || 16 })} />
              </div>
              <div>
                <label className="field-label" htmlFor="blk-color">Cor</label>
                <input id="blk-color" type="color" className="field-input h-10 p-1" value={b.color} onChange={(e) => updateBlock(b.id, { color: e.target.value })} />
              </div>
            </div>
            {alignButtons(b.align, (align) => updateBlock(b.id, { align }))}
          </div>
        );
      case "image":
        return (
          <div className="space-y-3">
            <div>
              <label className="field-label" htmlFor="blk-src">URL da imagem</label>
              <input id="blk-src" className="field-input" placeholder="https://… ou /uploads/…" value={b.src} onChange={(e) => updateBlock(b.id, { src: e.target.value })} />
            </div>
            <div>
              <span className="field-label">Ou enviar arquivo (PNG/JPG/WebP, máx. 5 MB)</span>
              <input
                ref={(el) => { fileRefs.current[b.id] = el; }}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadImage(b.id, f);
                  e.target.value = "";
                }}
              />
              <button type="button" onClick={() => fileRefs.current[b.id]?.click()} className="btn-ghost-native w-full justify-center">
                <ImagePlus className="h-4 w-4" aria-hidden /> {uploadState?.blockId === b.id && uploadState.kind === "uploading" ? "Enviando…" : "Enviar imagem"}
              </button>
              {uploadState?.blockId === b.id && uploadState.kind === "error" && <p role="alert" className="text-xs text-red-300">{uploadState.message}</p>}
            </div>
            <div>
              <label className="field-label" htmlFor="blk-alt">Texto alternativo (alt)</label>
              <input id="blk-alt" className="field-input" value={b.alt} onChange={(e) => updateBlock(b.id, { alt: e.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor="blk-link">Link ao clicar (opcional)</label>
              <input id="blk-link" className="field-input" placeholder="https://…" value={b.linkUrl ?? ""} onChange={(e) => updateBlock(b.id, { linkUrl: e.target.value || undefined } as Partial<EmailBlock>)} />
            </div>
            <div>
              <label className="field-label" htmlFor="blk-width">Largura (%)</label>
              <input id="blk-width" type="number" min={10} max={100} className="field-input" value={b.widthPct} onChange={(e) => updateBlock(b.id, { widthPct: Math.min(100, Math.max(10, Number(e.target.value) || 100)) })} />
            </div>
            {alignButtons(b.align, (align) => updateBlock(b.id, { align }))}
          </div>
        );
      case "button":
        return (
          <div className="space-y-3">
            <div>
              <label className="field-label" htmlFor="blk-label">Texto do botão</label>
              <input id="blk-label" className="field-input" value={b.label} onChange={(e) => updateBlock(b.id, { label: e.target.value })} />
              {variableChips(b.id, "label")}
            </div>
            <div>
              <label className="field-label" htmlFor="blk-url">URL de destino</label>
              <input id="blk-url" className="field-input" placeholder="https://…" value={b.url} onChange={(e) => updateBlock(b.id, { url: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="blk-bg">Fundo</label>
                <input id="blk-bg" type="color" className="field-input h-10 p-1" value={b.backgroundColor} onChange={(e) => updateBlock(b.id, { backgroundColor: e.target.value })} />
              </div>
              <div>
                <label className="field-label" htmlFor="blk-fg">Texto</label>
                <input id="blk-fg" type="color" className="field-input h-10 p-1" value={b.textColor} onChange={(e) => updateBlock(b.id, { textColor: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="field-label" htmlFor="blk-radius">Arredondamento (px)</label>
              <input id="blk-radius" type="number" min={0} max={40} className="field-input" value={b.borderRadius} onChange={(e) => updateBlock(b.id, { borderRadius: Number(e.target.value) || 0 })} />
            </div>
            {alignButtons(b.align, (align) => updateBlock(b.id, { align }))}
          </div>
        );
      case "divider":
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="blk-color">Cor</label>
                <input id="blk-color" type="color" className="field-input h-10 p-1" value={b.color} onChange={(e) => updateBlock(b.id, { color: e.target.value })} />
              </div>
              <div>
                <label className="field-label" htmlFor="blk-thick">Espessura (px)</label>
                <input id="blk-thick" type="number" min={1} max={12} className="field-input" value={b.thickness} onChange={(e) => updateBlock(b.id, { thickness: Number(e.target.value) || 1 })} />
              </div>
            </div>
            <div>
              <label className="field-label" htmlFor="blk-width">Largura (%)</label>
              <input id="blk-width" type="number" min={5} max={100} className="field-input" value={b.widthPct} onChange={(e) => updateBlock(b.id, { widthPct: Math.min(100, Math.max(5, Number(e.target.value) || 100)) })} />
            </div>
            {alignButtons(b.align, (align) => updateBlock(b.id, { align }))}
          </div>
        );
      case "spacer":
        return (
          <div>
            <label className="field-label" htmlFor="blk-height">Altura (px)</label>
            <input id="blk-height" type="number" min={4} max={200} className="field-input" value={b.height} onChange={(e) => updateBlock(b.id, { height: Math.min(200, Math.max(4, Number(e.target.value) || 24)) })} />
          </div>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho do envio */}
      <section className="card-panel space-y-3 p-4" aria-label="Configuração de envio">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="field-label" htmlFor="em-subject">Assunto *</label>
            <input id="em-subject" className="field-input" maxLength={200} placeholder="Seu bônus chegou, {{primeiro_nome}}!" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="em-preheader">Preheader (prévia na caixa de entrada)</label>
            <input id="em-preheader" className="field-input" maxLength={300} value={preheader} onChange={(e) => setPreheader(e.target.value)} />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="field-label" htmlFor="em-provider">Provedor de envio</label>
            <select id="em-provider" className="field-input" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">Padrão (primeira conexão)</option>
              {props.providers.map((p) => (
                <option key={p.id} value={p.id}>{p.label}{p.configured ? "" : " (não conectado)"}</option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-zinc-500">Credenciais em Integrações → Resend/SMTP.</p>
          </div>
          <div>
            <label className="field-label" htmlFor="em-from-name">Nome do remetente</label>
            <input id="em-from-name" className="field-input" placeholder="Sua Empresa" value={fromName} onChange={(e) => setFromName(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="em-from-email">E-mail remetente (From)</label>
            <input id="em-from-email" type="email" className="field-input" placeholder="contato@empresa.com" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="em-reply">Responder para (reply-to)</label>
            <input id="em-reply" type="email" className="field-input" placeholder="suporte@empresa.com" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} />
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Modo de visualização">
          {([
            ["edit", Monitor, "Editar"],
            ["desktop", Monitor, "Desktop"],
            ["mobile", Smartphone, "Mobile"],
          ] as const).map(([mode, Icon, label]) => (
            <button key={mode} type="button" aria-pressed={previewMode === mode} onClick={() => setPreviewMode(mode)} className={`btn-ghost-native ${previewMode === mode ? "border-blue-400/50 bg-blue-400/10 text-blue-200" : ""}`}>
              <Icon className="h-4 w-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
        <span className="mx-1 hidden h-5 w-px bg-white/10 sm:block" aria-hidden />
        <button type="button" className="btn-ghost-native" disabled={!canUndo} onClick={undo} aria-label="Desfazer"><Undo2 className="h-4 w-4" aria-hidden /> Desfazer</button>
        <button type="button" className="btn-ghost-native" disabled={!canRedo} onClick={redo} aria-label="Refazer"><Redo2 className="h-4 w-4" aria-hidden /> Refazer</button>
        <span className="ms-auto" />
        <button type="button" className="btn-ghost-native" disabled={!canUndo || !props.campaignId} onClick={undo} aria-label="Desfazer"><Undo2 className="h-4 w-4" aria-hidden /> Desfazer</button>
        <button type="button" className="btn-ghost-native" disabled={!canRedo || !props.campaignId} onClick={redo} aria-label="Refazer"><Redo2 className="h-4 w-4" aria-hidden /> Refazer</button>
        <span className="mx-1 hidden h-5 w-px bg-white/10 sm:block" aria-hidden />
        <button type="button" className="btn-primary-native" disabled={saveState.kind === "saving"} onClick={() => void save()}>
          {saveState.kind === "saving" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} {props.campaignId ? "Salvar e-mail" : "Salvar rascunho de e-mail"}
        </button>
      </div>
      {saveState.kind === "saved" && <p role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">{saveState.message}</p>}
      {saveState.kind === "error" && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">{saveState.message}</p>}

      {previewMode !== "edit" ? (
        <section className="card-panel p-4" aria-label={`Prévia ${previewMode}`}>
          <p className="mb-3 text-sm text-zinc-400">
            Prévia {previewMode === "mobile" ? "mobile (375px)" : "desktop (600px)"} de <strong className="text-zinc-200">{props.campaignName}</strong> — HTML compilado (tabelas + estilos inline).
          </p>
          <div className={previewMode === "mobile" ? "mx-auto w-[375px] max-w-full overflow-hidden rounded-2xl border border-white/10" : "mx-auto max-w-[600px] overflow-hidden rounded-2xl border border-white/10"}>
            <iframe title="Prévia do e-mail" srcDoc={compiledHtml} sandbox="" className="h-[560px] w-full bg-white" />
          </div>
        </section>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[280px_minmax(0,1fr)_320px]">
          {/* Paleta */}
          <section className="card-panel p-3" aria-label="Blocos disponíveis">
            <h2 className="mb-2 text-xs font-bold tracking-wide text-zinc-300 uppercase">Arraste para o e-mail</h2>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-1">
              {PALETTE.map((type) => (
                <button
                  key={type}
                  type="button"
                  draggable
                  onDragStart={() => { dragPaletteRef.current = type; }}
                  onDragEnd={() => { dragPaletteRef.current = null; setDropIndex(null); }}
                  onClick={() => addBlock(type)}
                  className="cursor-grab rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-sm font-medium text-zinc-200 transition hover:border-blue-400/40 hover:bg-blue-400/10 active:cursor-grabbing"
                >
                  + {EMAIL_BLOCK_LABELS[type]}
                  <span className="block text-[11px] font-normal text-zinc-500">arrastar ou clicar</span>
                </button>
              ))}
            </div>
            <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3">
              <label className="field-label" htmlFor="em-bg">Fundo do e-mail</label>
              <input id="em-bg" type="color" className="field-input h-10 p-1" value={doc.backgroundColor} onChange={(e) => updateBlockBg(doc, e.target.value)} />
              <label className="field-label" htmlFor="em-pagebg">Fundo externo</label>
              <input id="em-pagebg" type="color" className="field-input h-10 p-1" value={doc.pageBackgroundColor} onChange={(e) => {
                const next = clone(doc); next.pageBackgroundColor = e.target.value; commit(next);
              }} />
            </div>
          </section>

          {/* Canvas */}
          <section className="card-panel p-3" aria-label="Layout do e-mail">
            <div className="mx-auto max-w-[600px] overflow-hidden rounded-xl border border-white/10" style={{ background: doc.backgroundColor }}>
              {doc.blocks.map((block, i) => (
                <div key={block.id}>
                  {dropIndex === i && <div className="h-1 bg-blue-400" aria-hidden />}
                  <div
                    onClick={() => setSelectedId(block.id)}
                    onDragOver={(e) => { e.preventDefault(); setDropIndex(i); }}
                    onDrop={(e) => { e.preventDefault(); handleDropOnIndex(i); }}
                    className={`group relative px-4 py-2 ${selectedId === block.id ? "bg-blue-400/[0.08] outline-2 -outline-offset-2 outline-blue-400" : "hover:bg-white/[0.03]"}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Bloco ${BLOCK_ICON_LABEL[block.type]}`}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedId(block.id); } }}
                  >
                    <div className="absolute top-1 left-1 flex items-center gap-0.5 rounded-lg border border-white/10 bg-zinc-900/90 px-1 py-0.5 opacity-0 transition group-hover:opacity-100">
                      <span
                        draggable
                        onDragStart={() => setDraggingId(block.id)}
                        onDragEnd={() => { setDraggingId(null); setDropIndex(null); }}
                        className="cursor-grab p-0.5 text-zinc-300"
                        aria-label="Arrastar bloco"
                        title="Arrastar para reordenar"
                      >
                        <GripVertical className="h-4 w-4" aria-hidden />
                      </span>
                      <button type="button" className="p-0.5 text-zinc-300 hover:text-white" onClick={(e) => { e.stopPropagation(); moveBlock(block.id, -1); }} aria-label="Mover para cima"><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
                      <button type="button" className="p-0.5 text-zinc-300 hover:text-white" onClick={(e) => { e.stopPropagation(); moveBlock(block.id, 1); }} aria-label="Mover para baixo"><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
                      <button type="button" className="p-0.5 text-zinc-300 hover:text-white" onClick={(e) => { e.stopPropagation(); duplicateBlock(block.id); }} aria-label="Duplicar bloco"><Copy className="h-3.5 w-3.5" aria-hidden /></button>
                      <button type="button" className="p-0.5 text-red-300 hover:text-red-200" onClick={(e) => { e.stopPropagation(); removeBlock(block.id); }} aria-label="Remover bloco"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                    </div>
                    <span className="mb-1 block text-[10px] font-semibold tracking-wide text-zinc-500 uppercase">{EMAIL_BLOCK_LABELS[block.type]}</span>
                    {renderBlockPreview(block)}
                  </div>
                </div>
              ))}
              {dropIndex === doc.blocks.length && <div className="h-1 bg-blue-400" aria-hidden />}
              <div
                className="py-3 text-center text-xs text-zinc-500"
                onDragOver={(e) => { e.preventDefault(); setDropIndex(doc.blocks.length); }}
                onDrop={(e) => { e.preventDefault(); handleDropOnIndex(doc.blocks.length); }}
              >
                Solte aqui para adicionar ao final
              </div>
            </div>
          </section>

          {/* Propriedades */}
          <section className="card-panel space-y-3 p-4 xl:sticky xl:top-4" aria-label="Propriedades do bloco">
            <h2 className="text-xs font-bold tracking-wide text-zinc-300 uppercase">
              {selected ? `Propriedades — ${EMAIL_BLOCK_LABELS[selected.type]}` : "Propriedades"}
            </h2>
            {renderProperties()}
            {selected && (
              <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                <button type="button" className="btn-ghost-native" onClick={() => duplicateBlock(selected.id)}><Copy className="h-4 w-4" aria-hidden /> Duplicar</button>
                <button type="button" className="btn-ghost-native text-red-300 hover:bg-red-400/10" onClick={() => removeBlock(selected.id)}><Trash2 className="h-4 w-4" aria-hidden /> Remover</button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Teste */}
      <section className="card-panel space-y-3 p-4" aria-label="Enviar e-mail de teste">
        <h2 className="text-sm font-bold text-zinc-200">Enviar e-mail de teste</h2>
        <p className="text-xs text-zinc-500">Usa o documento atual (mesmo sem salvar) e o provedor configurado acima. Variáveis são enviadas literais no teste.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input type="email" className="field-input sm:max-w-sm" placeholder="voce@empresa.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} aria-label="E-mail para o teste" />
          <button type="button" className="btn-primary-native justify-center" disabled={testState.kind === "sending" || !props.campaignId} onClick={() => void sendTest()}>
            {testState.kind === "sending" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Enviar teste
          </button>
        </div>
        {testState.kind === "done" && <p role="status" className="text-sm text-emerald-200">{testState.message}</p>}
        {testState.kind === "error" && <p role="alert" className="text-sm text-red-300">{testState.message}</p>}
      </section>
    </div>
  );

  function updateBlockBg(current: EmailDocument, color: string) {
    const next = clone(current);
    next.backgroundColor = color;
    commit(next);
  }
}
