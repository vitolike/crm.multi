import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EmailImageMime } from "./validators";

/**
 * Storage de imagens das campanhas de e-mail.
 * Driver local (padrão): grava em public/uploads/campaigns/<aaaamm>/<uuid>.<ext>
 * e serve pela própria app (Next static). Driver S3/R2: PUT assinado SigV4
 * quando EMAIL_STORAGE_S3_BUCKET (+ endpoint/credenciais) está configurado —
 * funciona com AWS S3 e Cloudflare R2 (API S3-compatível).
 * A URL retornada é sempre pública e absoluta quando APP_URL está definida,
 * senão o caminho relativo (/uploads/...), resolvido pelo cliente.
 */

export interface StoredImage {
  url: string;
  key: string;
  mime: EmailImageMime;
  sizeBytes: number;
}

const env = (key: string) => process.env[key]?.trim() || "";

export function publicBaseUrl(): string {
  return env("APP_URL").replace(/\/+$/, "");
}

function toPublicUrl(relativePath: string): string {
  const base = publicBaseUrl();
  return base ? `${base}${relativePath}` : relativePath;
}

/* ------------------------------------------------------------------- local */

async function saveLocal(
  bytes: Uint8Array,
  ext: string,
  mime: EmailImageMime,
): Promise<StoredImage> {
  const now = new Date();
  const folder = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const filename = `${randomUUID()}.${ext}`;
  const relativeDir = `uploads/campaigns/${folder}`;
  const root = env("EMAIL_UPLOAD_DIR") || path.join(process.cwd(), "public");
  const absDir = path.join(root, relativeDir);
  await mkdir(absDir, { recursive: true });
  await writeFile(path.join(absDir, filename), bytes);
  const key = `${relativeDir}/${filename}`;
  return { url: toPublicUrl(`/${key}`), key, mime, sizeBytes: bytes.length };
}

/* --------------------------------------------------------------- S3 / R2 */

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

async function saveS3(
  bytes: Uint8Array,
  ext: string,
  mime: EmailImageMime,
): Promise<StoredImage> {
  const bucket = env("EMAIL_STORAGE_S3_BUCKET");
  const region = env("EMAIL_STORAGE_S3_REGION") || "auto";
  const endpoint = (env("EMAIL_STORAGE_S3_ENDPOINT") || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, "");
  const accessKey = env("EMAIL_STORAGE_S3_ACCESS_KEY_ID");
  const secret = env("EMAIL_STORAGE_S3_SECRET_ACCESS_KEY");
  const publicBase = env("EMAIL_STORAGE_PUBLIC_BASE").replace(/\/+$/, "");
  const now = new Date();
  const folder = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const key = `campaigns/${folder}/${randomUUID()}.${ext}`;
  const urlPath = `/${bucket}/${key}`;
  const host = new URL(endpoint).host;
  const payloadHash = sha256Hex(bytes);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const canonicalHeaders = `content-type:${mime}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = ["PUT", urlPath, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const hmac = (keyBytes: Buffer | string, data: string) =>
    createHmac("sha256", keyBytes).update(data).digest();
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const res = await fetch(`${endpoint}${urlPath}`, {
    method: "PUT",
    headers: {
      "Content-Type": mime,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    },
    body: Buffer.from(bytes),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Storage S3/R2 recusou o upload (HTTP ${res.status} ${text.slice(0, 200)}).`);
  }
  return {
    url: publicBase ? `${publicBase}/${key}` : `${endpoint}/${bucket}/${key}`,
    key,
    mime,
    sizeBytes: bytes.length,
  };
}

export async function saveEmailImage(
  bytes: Uint8Array,
  mime: EmailImageMime,
  ext: string,
): Promise<StoredImage> {
  if (env("EMAIL_STORAGE_S3_BUCKET") && env("EMAIL_STORAGE_S3_ACCESS_KEY_ID") && env("EMAIL_STORAGE_S3_SECRET_ACCESS_KEY")) {
    return saveS3(bytes, ext, mime);
  }
  return saveLocal(bytes, ext, mime);
}
