import { describe, expect, it } from "vitest";
import {
  buildLeadFromRow,
  dedupValues,
  detectDelimiter,
  extractCustomFields,
  normalizePhoneToE164,
  normalizeTags,
  parseDelimited,
  parseJsonTable,
  sanitizeCsvCell,
  serializeDelimited,
  serializeJson,
  suggestMapping,
  validateCustomFieldValue,
  validateLeadRow,
} from "./leads-io";
import { leadCreateSchema, leadListQuerySchema } from "./validators";
import { buildPageHref } from "@/components/pagination";

describe("parseDelimited", () => {
  it("detecta ; (Excel BR) e remove BOM", () => {
    const text = "﻿nome;email\nAna;ana@example.com\nBeto;beto@example.com";
    expect(detectDelimiter(text)).toBe(";");
    const parsed = parseDelimited(text);
    expect(parsed.headers).toEqual(["nome", "email"]);
    expect(parsed.rows).toEqual([
      ["Ana", "ana@example.com"],
      ["Beto", "beto@example.com"],
    ]);
    expect(parsed.rowNumbers).toEqual([2, 3]);
  });

  it("respeita aspas com ; e quebra de linha dentro da celula", () => {
    const text = 'nome;obs\nAna;"linha1\nlinha2; com ;"\nBeto;ok';
    const parsed = parseDelimited(text, { delimiter: ";" });
    expect(parsed.rows[0]).toEqual(["Ana", "linha1\nlinha2; com ;"]);
    expect(parsed.rows[1]).toEqual(["Beto", "ok"]);
  });

  it("suporta TSV colado e cabecalho ausente", () => {
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    const parsed = parseDelimited("a\tb\n1\t2", { hasHeader: false });
    expect(parsed.headers).toEqual(["Coluna 1", "Coluna 2"]);
    expect(parsed.rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("pula linhas ate a linha do cabecalho", () => {
    const parsed = parseDelimited("lixo inicial\nnome,email\nAna,a@b.com", { headerRow: 1 });
    expect(parsed.headers).toEqual(["nome", "email"]);
    expect(parsed.rows).toEqual([["Ana", "a@b.com"]]);
    expect(parsed.rowNumbers).toEqual([3]);
  });

  it("parseJsonTable aceita array e {data:[...]}", () => {
    expect(parseJsonTable([{ name: "Ana", score: 10 }]).rows).toEqual([["Ana", "10"]]);
    const wrapped = parseJsonTable({ data: [{ name: "Beto" }] });
    expect(wrapped.headers).toEqual(["name"]);
    expect(wrapped.rows).toEqual([["Beto"]]);
    expect(() => parseJsonTable({ nope: 1 })).toThrow(/array de objetos/);
  });
});

describe("normalizacao", () => {
  it("telefone para E.164", () => {
    expect(normalizePhoneToE164("(11) 99999-0000")).toBe("+5511999990000");
    expect(normalizePhoneToE164("11999990000")).toBe("+5511999990000");
    expect(normalizePhoneToE164("+55 11 99999-0000")).toBe("+5511999990000");
    expect(normalizePhoneToE164("+1 (415) 555-0132")).toBe("+14155550132");
    expect(normalizePhoneToE164("123")).toBeNull();
    expect(normalizePhoneToE164("")).toBeNull();
  });

  it("tags lowercase, sem duplicados", () => {
    expect(normalizeTags("VIP, cassino; VIP | novo")).toEqual(["vip", "cassino", "novo"]);
    expect(normalizeTags(["A", "a", " B "])).toEqual(["a", "b"]);
  });

  it("extractCustomFields remove chaves de sistema", () => {
    expect(
      extractCustomFields({ player_id: "P1", tags: ["vip"], follow_up_at: "2026-01-01", optout_whatsapp: true }),
    ).toEqual({ player_id: "P1" });
  });
});

describe("CSV injection", () => {
  it("prefixa celulas de formula, mas nao telefones +55", () => {
    expect(sanitizeCsvCell("=2+5")).toBe("'=2+5");
    expect(sanitizeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell("-cmd")).toBe("'-cmd");
    expect(sanitizeCsvCell("+5511999990000")).toBe("+5511999990000");
    expect(sanitizeCsvCell("Ana")).toBe("Ana");
  });

  it("serializa escapando delimitador e aspas", () => {
    const out = serializeDelimited(
      [
        ["nome", "obs"],
        ["Ana", 'disse "oi"; tchau'],
      ],
      { delimiter: ";", bom: false },
    );
    expect(out).toContain('"disse ""oi""; tchau"');
  });

  it("serializeJson usa o cabecalho como chaves", () => {
    expect(JSON.parse(serializeJson([["nome", "score"], ["Ana", 10]]))).toEqual([{ nome: "Ana", score: 10 }]);
  });
});

describe("campos dinamicos", () => {
  const vip = { key: "vip_tier", label: "VIP", type: "select", options: ["bronze", "silver", "gold"] };

  it("select valida opcoes", () => {
    expect(validateCustomFieldValue(vip, "silver")).toEqual({ ok: true, value: "silver" });
    const bad = validateCustomFieldValue(vip, "diamond");
    expect(bad.ok).toBe(false);
  });

  it("required vazio falha; opcional vazio passa", () => {
    expect(validateCustomFieldValue({ ...vip, required: true }, "").ok).toBe(false);
    expect(validateCustomFieldValue(vip, "")).toEqual({ ok: true, value: undefined });
  });

  it("number aceita virgula decimal e respeita min/max", () => {
    const def = { key: "renda", label: "Renda", type: "number", validation_rules: { min: 0, max: 100 } };
    expect(validateCustomFieldValue(def, "12,5")).toEqual({ ok: true, value: 12.5 });
    expect(validateCustomFieldValue(def, 101).ok).toBe(false);
    expect(validateCustomFieldValue(def, "abc").ok).toBe(false);
  });

  it("phone/email/date/multiselect/checkbox/regex", () => {
    expect(validateCustomFieldValue({ key: "tel", label: "Tel", type: "phone" }, "(11) 99999-0000")).toEqual({
      ok: true,
      value: "+5511999990000",
    });
    expect(validateCustomFieldValue({ key: "e", label: "E", type: "email" }, " ANA@X.COM ")).toEqual({
      ok: true,
      value: "ana@x.com",
    });
    expect(validateCustomFieldValue({ key: "d", label: "D", type: "date" }, "2026-02-30").ok).toBe(false);
    expect(validateCustomFieldValue({ key: "d", label: "D", type: "date" }, "2026-01-15")).toEqual({ ok: true, value: "2026-01-15" });
    expect(
      validateCustomFieldValue({ key: "m", label: "M", type: "multiselect", options: ["a", "b"] }, "a;b,a"),
    ).toEqual({ ok: true, value: ["a", "b"] });
    expect(validateCustomFieldValue({ key: "b", label: "B", type: "checkbox" }, "sim")).toEqual({ ok: true, value: true });
    expect(
      validateCustomFieldValue({ key: "c", label: "C", type: "text", validation_rules: { regex: "^P-\\d+$" } }, "X-1").ok,
    ).toBe(false);
  });
});

describe("mapeamento e montagem de linha", () => {
  it("sugere nativos por sinonimos acentuados e customs por rotulo", () => {
    const headers = ["Nome", "E-mail", "Telefone", "Player ID", "coluna-x"];
    const defs = [{ key: "player_id", label: "Player ID" }];
    expect(suggestMapping(headers, defs)).toEqual(["name", "email", "phone", "custom:player_id", "ignore"]);
  });

  it("buildLeadFromRow monta nativos, metadata e tags", () => {
    const lead = buildLeadFromRow(
      ["Ana", "ANA@X.COM", "11999990000", "P-9", "external-1", "VIP, Novo"],
      ["name", "email", "phone", "custom:player_id", "metadata:external_id", "metadata:tags"],
    );
    expect(lead?.email).toBe("ana@x.com");
    expect(lead?.metadata).toEqual({ player_id: "P-9", external_id: "external-1", tags: ["vip", "novo"] });
  });

  it("validateLeadRow reprova CPF invalido e aceita valido", () => {
    expect(validateLeadRow({ name: "Ana", cpf: "11111111111" }).ok).toBe(false);
    expect(validateLeadRow({ name: "Ana Souza", cpf: "529.982.247-25", email: "ana@x.com" }).ok).toBe(true);
  });
});

describe("dedup", () => {
  it("extrai valores por estrategia", () => {
    const lead = { email: "ANA@X.COM", phone: "(11) 99999-0000", cpf: "111", metadata: { external_id: "E1" } };
    expect(dedupValues("auto", lead)).toEqual({ cpf: "111", email: "ana@x.com" });
    expect(dedupValues("phone", lead)).toEqual({ phone: "+5511999990000" });
    expect(dedupValues("external_id", lead)).toEqual({ externalId: "E1" });
    expect(dedupValues("email+phone", lead)).toEqual({ email: "ana@x.com", phone: "+5511999990000" });
    expect(dedupValues("email", {})).toEqual({});
  });
});

describe("validators de lead", () => {
  const base = {
    company_id: "11111111-1111-1111-1111-111111111111",
    niche_id: "22222222-2222-2222-2222-222222222222",
    name: "Ana Souza",
  };

  it("normaliza telefone para E.164 no schema", () => {
    const parsed = leadCreateSchema.parse({ ...base, phone: "(11) 99999-0000", email: " ANA@X.COM " });
    expect(parsed.phone).toBe("+5511999990000");
    expect(parsed.email).toBe("ana@x.com");
  });

  it("rejeita telefone invalido", () => {
    expect(() => leadCreateSchema.parse({ ...base, phone: "123" })).toThrow();
  });

  it("leadListQuery: per_page vence limit; sort default created_at", () => {
    const q = leadListQuerySchema.parse({ limit: "10", per_page: "50" });
    expect(q.limit).toBe(50);
    expect(q.sort).toBe("created_at");
    expect(leadListQuerySchema.parse({}).limit).toBe(50);
  });
});

describe("paginacao", () => {
  it("buildPageHref preserva filtros, troca pagina e remove vazios", () => {
    const href = buildPageHref("/leads", { q: "ana", status: "novo", page: "2", sort: undefined }, { page: "3" });
    expect(href).toBe("/leads?q=ana&status=novo&page=3");
    expect(buildPageHref("/leads", { q: "ana" }, { q: undefined })).toBe("/leads");
  });
});
