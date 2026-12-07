import { describe, expect, it } from "vitest";
import { hashWebhookSecret, verifyWebhookSecret } from "./lead-io-service";

describe("segredo de webhook", () => {
  it("aceita o segredo correto e rejeita incorreto/vazio", () => {
    const hash = hashWebhookSecret("segredo-de-teste");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWebhookSecret("segredo-de-teste", hash)).toBe(true);
    expect(verifyWebhookSecret("segredo-errado", hash)).toBe(false);
    expect(verifyWebhookSecret("", hash)).toBe(false);
    expect(verifyWebhookSecret(null, hash)).toBe(false);
    expect(verifyWebhookSecret("segredo-de-teste", "nao-e-hex")).toBe(false);
  });
});
