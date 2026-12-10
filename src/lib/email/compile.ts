import type { EmailBlock, EmailDocument } from "./blocks";

/**
 * Compilação documento -> HTML de e-mail (table-based, estilos inline,
 * 600px com media query p/ mobile, ghost table MSO p/ Outlook desktop).
 * Todo texto do usuário é escapado: nada de HTML/JS injetado pelo editor.
 * As variáveis {{chave}} são preservadas como texto (resolvidas por lead
 * no enqueue, com escape — ver renderTemplateValues).
 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const SAFE_URL = /^(https?:\/\/|mailto:|tel:)/i;
export function safeHref(url: string): string {
  const trimmed = url.trim();
  return SAFE_URL.test(trimmed) ? trimmed : "#";
}

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const safeColor = (c: string, fallback: string) => (HEX.test(c.trim()) ? c.trim() : fallback);
const clamp = (n: number, min: number, max: number, fallback: number) =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function blockHtml(block: EmailBlock): string {
  const pad = `padding:0 24px;`;
  switch (block.type) {
    case "heading": {
      const size = clamp(block.fontSize || (block.level === 1 ? 28 : block.level === 2 ? 22 : 18), 10, 64, 24);
      const color = safeColor(block.color, "#111827");
      return `<tr><td align="${block.align}" style="${pad}padding-top:8px;padding-bottom:8px;font-family:Arial,Helvetica,sans-serif;font-size:${size}px;line-height:1.25;font-weight:bold;color:${color};">${escapeHtml(block.text).replaceAll("\n", "<br>")}</td></tr>`;
    }
    case "text": {
      const size = clamp(block.fontSize, 10, 32, 16);
      const color = safeColor(block.color, "#374151");
      const inner = paragraphs(block.text)
        .map(
          (p) =>
            `<p style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:${size}px;line-height:1.5;color:${color};">${escapeHtml(p).replaceAll("\n", "<br>")}</p>`,
        )
        .join("");
      return `<tr><td align="${block.align}" style="${pad}padding-top:4px;padding-bottom:4px;">${inner}</td></tr>`;
    }
    case "image": {
      const width = clamp(block.widthPct, 10, 100, 100);
      const src = escapeHtml(block.src.trim());
      if (!src) return `<tr><td style="${pad}padding-top:12px;padding-bottom:12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#9ca3af;border:1px dashed #d1d5db;" align="center">[imagem sem endereço — envie uma imagem no editor]</td></tr>`;
      const img = `<img src="${src}" alt="${escapeHtml(block.alt)}" width="552" style="display:block;width:${width}%;max-width:100%;height:auto;border:0;" />`;
      const inner = block.linkUrl?.trim()
        ? `<a href="${escapeHtml(safeHref(block.linkUrl))}" target="_blank" style="text-decoration:none;">${img}</a>`
        : img;
      return `<tr><td align="${block.align}" style="${pad}padding-top:12px;padding-bottom:12px;">${inner}</td></tr>`;
    }
    case "button": {
      const bg = safeColor(block.backgroundColor, "#2563eb");
      const fg = safeColor(block.textColor, "#ffffff");
      const radius = clamp(block.borderRadius, 0, 40, 8);
      return `<tr><td align="${block.align}" style="${pad}padding-top:12px;padding-bottom:12px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:${radius}px;background:${bg};"><a href="${escapeHtml(safeHref(block.url))}" target="_blank" style="display:inline-block;padding:12px 28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:${fg};text-decoration:none;border-radius:${radius}px;">${escapeHtml(block.label)}</a></td></tr></table></td></tr>`;
    }
    case "divider": {
      const color = safeColor(block.color, "#e5e7eb");
      const thickness = clamp(block.thickness, 1, 12, 1);
      const width = clamp(block.widthPct, 5, 100, 100);
      return `<tr><td align="${block.align}" style="${pad}padding-top:12px;padding-bottom:12px;"><table role="presentation" width="${width}%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:${thickness}px solid ${color};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`;
    }
    case "spacer": {
      const height = clamp(block.height, 4, 200, 24);
      return `<tr><td style="font-size:0;line-height:0;height:${height}px;">&nbsp;</td></tr>`;
    }
  }
}

export function compileEmailHtml(doc: EmailDocument, opts: { title?: string } = {}): string {
  const bg = safeColor(doc.backgroundColor, "#ffffff");
  const pageBg = safeColor(doc.pageBackgroundColor, "#f3f4f6");
  const rows = doc.blocks.map(blockHtml).join("\n");
  const title = escapeHtml(opts.title?.trim() || "");
  // Ghost table (Outlook desktop) fixa 600px; clientes modernos usam o fluido.
  return `<!DOCTYPE html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="x-apple-disable-message-reformatting" />
<title>${title}</title>
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
  img{border:0;height:auto;line-height:100%;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}
  @media only screen and (max-width:620px){
    .email-container{width:100% !important;max-width:100% !important;}
    .email-pad{padding-left:16px !important;padding-right:16px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${pageBg};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${pageBg};">
<tr><td align="center" style="padding:24px 0;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="email-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${bg};">
<tbody>
${rows}
<tr><td style="height:16px;font-size:0;line-height:0;">&nbsp;</td></tr>
</tbody>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** Versão texto puro (fallback multipart e canais de texto). */
export function compileEmailText(doc: EmailDocument): string {
  const parts: string[] = [];
  for (const block of doc.blocks) {
    switch (block.type) {
      case "heading":
      case "text":
        if (block.text.trim()) parts.push(block.text.trim());
        break;
      case "button":
        parts.push(`${block.label.trim()}: ${block.url.trim()}`);
        break;
      case "image":
        if (block.src.trim() && block.alt.trim()) parts.push(`[Imagem: ${block.alt.trim()}] ${block.src.trim()}`);
        break;
      case "divider":
        parts.push("---");
        break;
      case "spacer":
        parts.push("");
        break;
    }
  }
  return parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Substitui {{chave}} pelos valores do lead, escapando cada valor
 * (seguro para embutir no HTML compilado). Chave ausente -> "".
 * Aceita prefixo metadata. igual ao renderTemplate de texto.
 */
export function renderTemplateValues(
  text: string,
  values: Record<string, string>,
  meta: Record<string, unknown>,
): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, rawKey: string) => {
    const key = rawKey.toLowerCase();
    if (key in values) return escapeHtml(values[key]);
    const metaKey = key.startsWith("metadata.") ? key.slice("metadata.".length) : key;
    const v = meta[metaKey];
    if (v === null || v === undefined) return "";
    return escapeHtml(typeof v === "object" ? JSON.stringify(v) : String(v));
  });
}
