import { describe, expect, it } from "vitest";
import {
  applicationCreateSchema,
  applicationListQuerySchema,
  applicationRollbackSchema,
  applicationStatusSchema,
  applicationUpdateSchema,
} from "../validators";

const validUpdate = {
  name: "Aplicação Teste",
  description: "Descrição curta",
  version: "1.2.3",
  status: "draft",
  icon_url: "https://example.com/icon.png",
  settings: { feature_x: true },
  metadata: {},
  expected_updated_at: "2026-01-01T12:00:00.000Z",
};

describe("applicationUpdateSchema (PUT)", () => {
  it("aceita payload válido completo", () => {
    const parsed = applicationUpdateSchema.parse(validUpdate);
    expect(parsed.name).toBe("Aplicação Teste");
    expect(parsed.version).toBe("1.2.3");
  });

  it("rejeita nome curto, descrição longa, versão não-semver e status inválido", () => {
    expect(applicationUpdateSchema.safeParse({ ...validUpdate, name: "ab" }).success).toBe(false);
    expect(
      applicationUpdateSchema.safeParse({ ...validUpdate, description: "x".repeat(501) }).success,
    ).toBe(false);
    expect(applicationUpdateSchema.safeParse({ ...validUpdate, version: "1.2" }).success).toBe(false);
    expect(applicationUpdateSchema.safeParse({ ...validUpdate, status: "published" }).success).toBe(
      false,
    );
  });

  it("rejeita ícone inválido e settings acima do teto serializado", () => {
    expect(
      applicationUpdateSchema.safeParse({ ...validUpdate, icon_url: "javascript:alert(1)" }).success,
    ).toBe(false);
    expect(
      applicationUpdateSchema.safeParse({
        ...validUpdate,
        settings: { blob: "x".repeat(21_000) },
      }).success,
    ).toBe(false);
  });

  it("exige expected_updated_at (optimistic locking)", () => {
    const withoutLock: Record<string, unknown> = { ...validUpdate };
    delete withoutLock.expected_updated_at;
    expect(applicationUpdateSchema.safeParse(withoutLock).success).toBe(false);
  });

  it("normaliza descrição/ícone vazios para null", () => {
    const parsed = applicationUpdateSchema.parse({ ...validUpdate, description: "", icon_url: "" });
    expect(parsed.description).toBeNull();
    expect(parsed.icon_url).toBeNull();
  });
});

describe("applicationCreateSchema (POST)", () => {
  it("aceita cadastro mínimo aplicando status default draft", () => {
    const parsed = applicationCreateSchema.parse({ name: "Nova Aplicação", version: "0.1.0" });
    expect(parsed.status).toBe("draft");
    expect(parsed.description).toBeNull();
  });

  it("aceita cadastro completo", () => {
    const parsed = applicationCreateSchema.parse({
      name: "Portal do Parceiro",
      description: "Área externa",
      version: "2.0.0",
      status: "active",
      icon_url: "https://example.com/logo.svg",
      settings: { sso: true },
      metadata: { dono: "produto" },
    });
    expect(parsed.status).toBe("active");
    expect(parsed.settings).toEqual({ sso: true });
  });

  it("rejeita nome curto, semver inválido, status fora do enum e ícone inválido", () => {
    const base = { name: "Aplicação Válida", version: "1.0.0" };
    expect(applicationCreateSchema.safeParse({ ...base, name: "ab" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ ...base, version: "1.0" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ ...base, status: "published" }).success).toBe(false);
    expect(
      applicationCreateSchema.safeParse({ ...base, icon_url: "https://example.com/x.exe" }).success,
    ).toBe(false);
  });

  it("não exige expected_updated_at (isso é só da edição)", () => {
    expect(
      applicationCreateSchema.safeParse({ name: "Sem Lock", version: "1.0.0" }).success,
    ).toBe(true);
  });
});

describe("applicationStatusSchema (PATCH status)", () => {
  it("aceita status válido com lock opcional", () => {
    expect(applicationStatusSchema.parse({ status: "inactive" }).status).toBe("inactive");
    expect(
      applicationStatusSchema.parse({
        status: "active",
        expected_updated_at: "2026-01-01T12:00:00.000Z",
      }).status,
    ).toBe("active");
  });

  it("rejeita status fora do enum", () => {
    expect(applicationStatusSchema.safeParse({ status: "deleted" }).success).toBe(false);
  });
});

describe("applicationRollbackSchema", () => {
  it("aceita exatamente um alvo (id xor número)", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(applicationRollbackSchema.parse({ version_id: id }).version_id).toBe(id);
    expect(applicationRollbackSchema.parse({ version_number: 2 }).version_number).toBe(2);
  });

  it("rejeita nenhum alvo, dois alvos e UUID inválido", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(applicationRollbackSchema.safeParse({}).success).toBe(false);
    expect(applicationRollbackSchema.safeParse({ version_id: id, version_number: 2 }).success).toBe(
      false,
    );
    expect(applicationRollbackSchema.safeParse({ version_id: "não-uuid" }).success).toBe(false);
  });
});

describe("applicationListQuerySchema", () => {
  it("aplica defaults de paginação e rejeita limite acima do teto", () => {
    expect(applicationListQuerySchema.parse({})).toMatchObject({ page: 1, limit: 25 });
    expect(applicationListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(
      applicationListQuerySchema.parse({ q: "  crm  ", status: "active" }).status,
    ).toBe("active");
  });
});
