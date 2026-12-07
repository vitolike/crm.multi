import { createHash, createHmac } from "node:crypto";

/** Assinatura AWS SigV4 mínima para a API v2 do Amazon SES (sem SDK). */

export interface SesCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

const sha256Hex = (data: string) => createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data, "utf8").digest();

export function sesEndpoint(region: string): string {
  return `https://email.${region}.amazonaws.com`;
}

/** GET ou POST JSON assinado na API v2 do SES. Retorna {status, body(parsed|null), text}. */
export async function sesRequest(
  creds: SesCredentials,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const region = creds.region || "us-east-1";
  const host = `email.${region}.amazonaws.com`;
  const bodyText = body === undefined ? "" : JSON.stringify(body);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    host,
    "x-amz-date": amzDate,
    "content-type": "application/json",
  };
  if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(bodyText));

  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaders = signedHeaders.split(";").map((h) => `${h}:${headers[h].trim()}\n`).join("");
  const payloadHash = sha256Hex(bodyText);
  const canonicalRequest = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/ses/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${creds.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "ses");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`${sesEndpoint(region)}${path}`, {
    method,
    headers: { ...headers, Authorization: authorization },
    body: body === undefined ? undefined : bodyText,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}
