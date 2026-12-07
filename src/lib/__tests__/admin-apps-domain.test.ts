import { describe, expect, it } from "vitest";
import type { ApplicationFields } from "@/db/schema";
import {
  base64DecodedBytes,
  MAX_ICON_DATA_URI_BYTES,
  diffSnapshots,
  isSameOriginRequest,
  isSemver,
  isStaleUpdate,
  planRollback,
  snapshotOf,
  summarizeChanges,
  validateIconUploadBytes,
  validateIconValue,
} from "../admin-apps-domain";

const base: ApplicationFields = {
  name: "CRM Multi",
  description: "Painel CRM",
  version: "1.0.0",
  status: "active",
  iconUrl: "https://example.com/icon.png",
  settings: { theme: "dark", pageSize: 25 },
  metadata: { team: "startz" },
};

describe("isSemver", () => {
  it("aceita versões semânticas válidas", () => {
    for (const v of ["0.0.1", "1.2.3", "10.20.30", "1.0.0-alpha.1", "2.0.0+build.5"]) {
      expect(isSemver(v)).toBe(true);
    }
  });

  it("rejeita formatos inválidos", () => {
    for (const v of ["1.0", "v1.2.3", "1.2.x", "01.2.3", "", "abc"]) {
      expect(isSemver(v)).toBe(false);
    }
  });
});

describe("validateIconValue", () => {
  it("aceita vazio e URLs de imagem", () => {
    expect(validateIconValue(null)).toBeNull();
    expect(validateIconValue("")).toBeNull();
    expect(validateIconValue("https://cdn.example.com/logo.svg")).toBeNull();
    expect(validateIconValue("https://example.com/a/b.JPG?v=2")).toBeNull();
  });

  it("aceita data URI pequena e rejeita acima de 512 KB", () => {
    const small = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;
    expect(validateIconValue(small)).toBeNull();

    const overBytes = 512 * 1024 + 3;
    const big = `data:image/png;base64,${Buffer.alloc(overBytes).toString("base64")}`;
    expect(validateIconValue(big)).toMatch(/512 KB/);
  });

  it("rejeita protocolos perigosos e extensões não-imagem", () => {
    expect(validateIconValue("javascript:alert(1)")).not.toBeNull();
    expect(validateIconValue("https://example.com/evil.exe")).not.toBeNull();
    expect(validateIconValue("data:text/html;base64,PHNjcmlwdD4=")).not.toBeNull();
    expect(validateIconValue("não é url")).not.toBeNull();
  });

  it("calcula bytes decodificados de base64 com padding", () => {
    expect(base64DecodedBytes("QQ==")).toBe(1); // "A"
    expect(base64DecodedBytes("QUI=")).toBe(2); // "AB"
    expect(base64DecodedBytes("QUJD")).toBe(3); // "ABC"
  });
});

describe("validateIconUploadBytes (upload binário)", () => {
  const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pngBytes = new Uint8Array([...PNG_HEAD, 0x00, 0x00, 0x00, 0x0d]);
  const svgBytes = (s: string) => new TextEncoder().encode(s);

  it("aceita PNG pela assinatura binária", () => {
    expect(validateIconUploadBytes(pngBytes)).toEqual({ ok: true, mime: "image/png" });
  });

  it("aceita SVG limpo (com e sem prólogo XML)", () => {
    expect(validateIconUploadBytes(svgBytes('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'))).toEqual({
      ok: true,
      mime: "image/svg+xml",
    });
    expect(
      validateIconUploadBytes(svgBytes('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>')).ok,
    ).toBe(true);
  });

  it("rejeita SVG com script ou handler inline", () => {
    expect(validateIconUploadBytes(svgBytes("<svg><script>alert(1)</script></svg>"))).toMatchObject({
      ok: false,
      status: 422,
    });
    expect(validateIconUploadBytes(svgBytes('<svg onload="alert(1)"></svg>'))).toMatchObject({
      ok: false,
      status: 422,
    });
  });

  it("rejeita conteúdo que não é PNG nem SVG (validação pelo conteúdo)", () => {
    expect(validateIconUploadBytes(svgBytes("isto não é imagem"))).toMatchObject({
      ok: false,
      status: 422,
    });
    expect(validateIconUploadBytes(svgBytes("GIF89a...."))).toMatchObject({ ok: false, status: 422 });
    // Nome/extensão não enganam: bytes de texto com cara de PNG falham.
    expect(validateIconUploadBytes(svgBytes("PNG falso qualquer"))).toMatchObject({
      ok: false,
      status: 422,
    });
  });

  it("rejeita vazio (422) e acima de 512 KB (413)", () => {
    expect(validateIconUploadBytes(new Uint8Array(0))).toMatchObject({ ok: false, status: 422 });
    const big = new Uint8Array(MAX_ICON_DATA_URI_BYTES + 1);
    big.set(PNG_HEAD);
    expect(validateIconUploadBytes(big)).toMatchObject({ ok: false, status: 413 });
  });
});

describe("snapshotOf / diffSnapshots", () => {
  it("normaliza espaços e vazios para null", () => {
    const snap = snapshotOf({ ...base, name: "  CRM Multi  ", description: "   ", iconUrl: "" });
    expect(snap.name).toBe("CRM Multi");
    expect(snap.description).toBeNull();
    expect(snap.iconUrl).toBeNull();
  });

  it("não detecta mudança para estado idêntico (inclusive ordem de chaves)", () => {
    const reordered = { ...base, settings: { pageSize: 25, theme: "dark" } };
    expect(diffSnapshots(base, reordered)).toEqual([]);
  });

  it("detecta mudanças campo a campo com valores antigo/novo", () => {
    const changes = diffSnapshots(base, { ...base, name: "Novo Nome", version: "1.1.0" });
    expect(changes.map((c) => c.field)).toEqual(["name", "version"]);
    expect(changes[0]).toMatchObject({ oldValue: "CRM Multi", newValue: "Novo Nome" });
    expect(summarizeChanges(changes)).toBe("Nome, Versão");
  });
});

describe("planRollback", () => {
  it("planeja a restauração dos campos do snapshot-alvo", () => {
    const target = { ...base, name: "Nome Antigo", status: "draft" as const };
    const { next, changes } = planRollback(base, target);
    expect(next).toEqual(snapshotOf(target));
    expect(changes.map((c) => c.field)).toEqual(["name", "status"]);
  });

  it("não gera mudanças quando já está no estado-alvo", () => {
    expect(planRollback(base, base).changes).toEqual([]);
  });
});

describe("concorrência otimista (isStaleUpdate)", () => {
  const current = new Date("2026-01-01T12:00:00.000Z");

  it("considera atualizado somente quando o relógio do cliente diverge", () => {
    expect(isStaleUpdate(current.toISOString(), current)).toBe(false);
    expect(isStaleUpdate("2026-01-01T11:59:59.000Z", current)).toBe(true);
    expect(isStaleUpdate(undefined, current)).toBe(false);
    expect(isStaleUpdate("lixo", current)).toBe(true);
  });
});

describe("isSameOriginRequest (CSRF)", () => {
  it("aceita mesma origem e ausência de Origin; rejeita origem cruzada", () => {
    expect(isSameOriginRequest("http://localhost:3000", "localhost:3000")).toBe(true);
    expect(isSameOriginRequest(null, "localhost:3000")).toBe(true);
    expect(isSameOriginRequest("https://malicioso.example", "localhost:3000")).toBe(false);
    expect(isSameOriginRequest("http://localhost:3000", null)).toBe(false);
  });
});
