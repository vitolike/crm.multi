import { describe, expect, it } from "vitest";
import { createBlock, type EmailBlock, type EmailDocument } from "../blocks";
import { compileEmailHtml, compileEmailText, renderTemplateValues, safeHref } from "../compile";
import { emailDocumentSchema, sniffEmailImage } from "../validators";

function doc(blocks: EmailDocument["blocks"]): EmailDocument {
  return { version: 1, backgroundColor: "#ffffff", pageBackgroundColor: "#f3f4f6", blocks };
}

describe("compileEmailHtml", () => {
  it("monta HTML table-based responsivo com estilos inline", () => {
    const heading = createBlock("heading") as Extract<EmailBlock, { type: "heading" }>;
    heading.text = "Olá {{primeiro_nome}}";
    const btn = createBlock("button") as Extract<EmailBlock, { type: "button" }>;
    btn.label = "Jogar agora";
    btn.url = "https://exemplo.com/play";
    const html = compileEmailHtml(doc([heading, btn]), { title: "Oi" });
    expect(html).toContain("<table");
    expect(html).toContain("max-width:600px");
    expect(html).toContain("@media only screen and (max-width:620px)");
    expect(html).toContain("[if mso]"); // ghost table Outlook
    expect(html).toContain("Jogar agora");
    expect(html).toContain('href="https://exemplo.com/play"');
    expect(html).toContain("{{primeiro_nome}}"); // variável preservada p/ render por lead
  });

  it("escapa texto do usuário (sem injeção de HTML/script)", () => {
    const text = createBlock("text") as Extract<EmailBlock, { type: "text" }>;
    text.text = '<script>alert(1)</script> <b>negrito</b>';
    const html = compileEmailHtml(doc([text]));
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("neutraliza URLs perigosas em botão/imagem", () => {
    const btn = createBlock("button") as Extract<EmailBlock, { type: "button" }>;
    btn.url = "javascript:alert(1)";
    const html = compileEmailHtml(doc([btn]));
    expect(html).not.toContain("javascript:");
    expect(safeHref("javascript:x")).toBe("#");
    expect(safeHref("mailto:a@b.com")).toBe("mailto:a@b.com");
  });

  it("imagem sem src vira placeholder honesto (não <img> quebrado)", () => {
    const img = createBlock("image") as Extract<EmailBlock, { type: "image" }>;
    const html = compileEmailHtml(doc([img]));
    expect(html).not.toContain("<img src=\"\"");
    expect(html).toContain("imagem sem endereço");
  });
});

describe("compileEmailText", () => {
  it("gera fallback texto com título, CTA e divisor", () => {
    const h = createBlock("heading") as Extract<EmailBlock, { type: "heading" }>;
    h.text = "Promoção";
    const t = createBlock("text") as Extract<EmailBlock, { type: "text" }>;
    t.text = "Corpo {{nome}}";
    const b = createBlock("button") as Extract<EmailBlock, { type: "button" }>;
    b.label = "Quero";
    b.url = "https://e.com/x";
    const text = compileEmailText(doc([h, t, b, createBlock("divider")]));
    expect(text).toContain("Promoção");
    expect(text).toContain("Corpo {{nome}}");
    expect(text).toContain("Quero: https://e.com/x");
    expect(text).toContain("---");
  });
});

describe("renderTemplateValues", () => {
  it("substitui escapando o valor do lead", () => {
    const out = renderTemplateValues("<p>Olá {{nome}}</p>", { nome: "<b>Ana</b>" }, {});
    expect(out).toBe("<p>Olá &lt;b&gt;Ana&lt;/b&gt;</p>");
  });

  it("resolve metadata.* e chave ausente vira vazio", () => {
    const out = renderTemplateValues("{{metadata.player_id}}|{{nada}}", {}, { player_id: "42" });
    expect(out).toBe("42|");
  });
});

describe("sniffEmailImage", () => {
  it("aceita PNG/JPEG/WebP pelos bytes", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    expect(sniffEmailImage(png)).toMatchObject({ ok: true, ext: "png" });
    expect(sniffEmailImage(jpg)).toMatchObject({ ok: true, ext: "jpg" });
    expect(sniffEmailImage(webp)).toMatchObject({ ok: true, ext: "webp" });
  });

  it("rejeita texto disfarçado e arquivo vazio", () => {
    expect(sniffEmailImage(new TextEncoder().encode("<html>oi</html>"))).toMatchObject({ ok: false, status: 422 });
    expect(sniffEmailImage(new Uint8Array(0))).toMatchObject({ ok: false, status: 422 });
  });

  it("rejeita acima do teto (413)", () => {
    const big = new Uint8Array(6 * 1024 * 1024);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(sniffEmailImage(big)).toMatchObject({ ok: false, status: 413 });
  });
});

describe("emailDocumentSchema", () => {
  it("aceita blocos válidos e aplica defaults", () => {
    const parsed = emailDocumentSchema.parse({
      version: 1,
      blocks: [
        { id: "a", type: "heading", text: "Oi" },
        { id: "b", type: "spacer" },
      ],
    });
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.backgroundColor).toBe("#ffffff");
  });

  it("rejeita URL javascript: em botão", () => {
    const result = emailDocumentSchema.safeParse({
      version: 1,
      blocks: [{ id: "b", type: "button", label: "X", url: "javascript:alert(1)" }],
    });
    expect(result.success).toBe(false);
  });

  it("rejeita documento sem blocos", () => {
    expect(emailDocumentSchema.safeParse({ version: 1, blocks: [] }).success).toBe(false);
  });
});
