import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Criptografia dos segredos das conexões de provedores (AES-256-GCM).
 * Chave derivada de INTEGRATION_ENCRYPTION_KEY (preferencial) ou AUTH_SECRET.
 * Formato: "enc:v1:<iv>.<tag>.<ciphertext>" (base64url).
 */

function key(): Buffer {
  const secret = process.env.INTEGRATION_ENCRYPTION_KEY?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "Defina INTEGRATION_ENCRYPTION_KEY ou AUTH_SECRET para salvar credenciais de integrações.",
    );
  }
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}.${tag.toString("base64url")}.${ct.toString("base64url")}`;
}

export function decryptSecret(stored: string): string {
  if (!stored.startsWith("enc:v1:")) return stored; // tolera valor legado em claro
  const [ivB, tagB, ctB] = stored.slice("enc:v1:".length).split(".");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB, "base64url")), decipher.final()]).toString("utf8");
}

export function isEncrypted(stored: string | undefined): boolean {
  return Boolean(stored?.startsWith("enc:v1:"));
}
