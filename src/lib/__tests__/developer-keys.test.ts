import { describe, expect, it } from "vitest";
import { generateApiKeyMaterial, hashApiKey } from "../developer-keys";

describe("chaves de API de terceiros (/developers)", () => {
  it("gera chave crm_ + 48 hex, prefixo de 12 e hash sha256 consistente", () => {
    const m = generateApiKeyMaterial();
    expect(m.plainKey).toMatch(/^crm_[0-9a-f]{48}$/);
    expect(m.keyPrefix).toBe(m.plainKey.slice(0, 12));
    expect(m.keyHash).toBe(hashApiKey(m.plainKey));
    expect(m.keyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("duas gerações são distintas", () => {
    expect(generateApiKeyMaterial().plainKey).not.toBe(generateApiKeyMaterial().plainKey);
  });

  it("hash é o mesmo formato usado na autenticação (auth.ts)", () => {
    // auth.ts compara sha256(presented) com api_keys.key_hash — mesmo digest aqui.
    expect(hashApiKey("crm_abc")).toHaveLength(64);
    expect(hashApiKey("crm_abc")).not.toBe(hashApiKey("crm_abd"));
  });
});
