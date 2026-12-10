/**
 * Documento editável de e-mail: lista ordenada de blocos (JSON persistido
 * na campanha) compilada para HTML seguro p/ clientes de e-mail.
 * Client-safe (sem imports de servidor) — usado pelo editor e pelo
 * compilador. Variáveis {{nome}} vivem dentro dos textos e são
 * substituídas por lead no envio (ver lib/campaigns.ts).
 */

export type BlockAlign = "left" | "center" | "right";

export type EmailBlock =
  | {
      id: string;
      type: "heading";
      text: string;
      level: 1 | 2 | 3;
      align: BlockAlign;
      color: string;
      fontSize: number;
    }
  | {
      id: string;
      type: "text";
      text: string;
      align: BlockAlign;
      color: string;
      fontSize: number;
    }
  | {
      id: string;
      type: "image";
      src: string;
      alt: string;
      linkUrl?: string;
      widthPct: number;
      align: BlockAlign;
    }
  | {
      id: string;
      type: "button";
      label: string;
      url: string;
      align: BlockAlign;
      backgroundColor: string;
      textColor: string;
      borderRadius: number;
    }
  | {
      id: string;
      type: "divider";
      color: string;
      thickness: number;
      widthPct: number;
      align: BlockAlign;
    }
  | { id: string; type: "spacer"; height: number };

export type EmailBlockType = EmailBlock["type"];

export interface EmailDocument {
  version: 1;
  /** fundo da área do e-mail (container) */
  backgroundColor: string;
  /** fundo externo (corpo) */
  pageBackgroundColor: string;
  blocks: EmailBlock[];
}

export const EMAIL_BLOCK_LABELS: Record<EmailBlockType, string> = {
  heading: "Título",
  text: "Texto",
  image: "Imagem",
  button: "Botão (CTA)",
  divider: "Divisor",
  spacer: "Espaçador",
};

let counter = 0;
export function newBlockId(): string {
  counter += 1;
  return `b_${Date.now().toString(36)}_${counter}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function createBlock(type: EmailBlockType): EmailBlock {
  const id = newBlockId();
  switch (type) {
    case "heading":
      return { id, type, text: "Título do e-mail", level: 1, align: "left", color: "#111827", fontSize: 28 };
    case "text":
      return {
        id,
        type,
        text: "Olá {{primeiro_nome}}, tudo bem?\n\nEscreva aqui o conteúdo da sua campanha.",
        align: "left",
        color: "#374151",
        fontSize: 16,
      };
    case "image":
      return { id, type, src: "", alt: "", widthPct: 100, align: "center" };
    case "button":
      return {
        id,
        type,
        label: "Clique aqui",
        url: "https://",
        align: "center",
        backgroundColor: "#2563eb",
        textColor: "#ffffff",
        borderRadius: 8,
      };
    case "divider":
      return { id, type, color: "#e5e7eb", thickness: 1, widthPct: 100, align: "center" };
    case "spacer":
      return { id, type, height: 24 };
  }
}

export function emptyEmailDocument(): EmailDocument {
  return {
    version: 1,
    backgroundColor: "#ffffff",
    pageBackgroundColor: "#f3f4f6",
    blocks: [createBlock("heading"), createBlock("text")],
  };
}

/** Documento inicial a partir do texto puro legado (templates.email.body). */
export function documentFromPlainText(body: string): EmailDocument {
  const doc = emptyEmailDocument();
  const text = body.trim();
  if (text) doc.blocks = [{ id: newBlockId(), type: "text", text, align: "left", color: "#374151", fontSize: 16 }];
  return doc;
}
