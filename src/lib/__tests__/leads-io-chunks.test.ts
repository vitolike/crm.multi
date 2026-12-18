import { describe, expect, it } from "vitest";
import { chunkRowsByBytes, IMPORT_CHUNK_BYTES } from "../leads-io";

describe("chunkRowsByBytes (envio em chunks — limite de corpo da Vercel)", () => {
  const row = (i: number) => ({ name: `Lead ${i}`, email: `lead${i}@example.com`, pad: "x".repeat(200) });

  it("lista vazia → nenhum chunk", () => {
    expect(chunkRowsByBytes([], 1000)).toEqual([]);
  });

  it("cabe em um chunk quando pequeno", () => {
    const rows = [row(1), row(2)];
    const chunks = chunkRowsByBytes(rows, 10_000);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toEqual(rows);
  });

  it("fatura por bytes preservando a ordem e nenhuma linha perdida", () => {
    const rows = Array.from({ length: 500 }, (_, i) => row(i));
    const chunks = chunkRowsByBytes(rows, 5_000);
    expect(chunks.length).toBeGreaterThan(1);
    const flat = chunks.flat();
    expect(flat).toHaveLength(500);
    expect(flat.map((r) => r.email)).toEqual(rows.map((r) => r.email));
    for (const chunk of chunks) {
      expect(JSON.stringify(chunk).length).toBeLessThanOrEqual(5_000);
    }
  });

  it("linha maior que o teto ainda vai sozinha em um chunk (nunca trava)", () => {
    const huge = { blob: "y".repeat(9_000) };
    const chunks = chunkRowsByBytes([row(1), huge, row(2)], 1_000);
    expect(chunks.flat()).toHaveLength(3);
    expect(chunks.some((c) => c.includes(huge))).toBe(true);
  });

  it("padrão de produção fica abaixo dos ~4,5 MB da Vercel", () => {
    expect(IMPORT_CHUNK_BYTES).toBeLessThan(4_500_000);
  });
});