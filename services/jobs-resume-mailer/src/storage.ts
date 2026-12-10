import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ResumeStorageDriver = "pg" | "local" | "s3";

function hmac(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function isS3Configured(): boolean {
  return Boolean(
    process.env.STORAGE_DRIVER === "s3" &&
      process.env.S3_BUCKET &&
      process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY
  );
}

async function s3SignedRequest(params: {
  method: "PUT" | "GET" | "DELETE";
  key: string;
  body?: Buffer;
  contentType?: string;
}): Promise<Response> {
  const bucket = process.env.S3_BUCKET || "";
  const region = process.env.AWS_REGION || "ap-south-1";
  const accessKey = process.env.AWS_ACCESS_KEY_ID || "";
  const secretKey = process.env.AWS_SECRET_ACCESS_KEY || "";

  const cleanKey = params.key.replace(/^\/+/, "");
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const endpoint = `https://${host}/${cleanKey}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.body || Buffer.alloc(0));

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    params.method,
    `/${cleanKey}`,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const authHeader =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(endpoint, {
    method: params.method,
    headers: {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      authorization: authHeader,
      ...(params.contentType ? { "content-type": params.contentType } : {}),
    },
    body: params.body ? new Uint8Array(params.body) : undefined,
  });
}

export function resolveStorageDriver(hasPostgres: boolean): ResumeStorageDriver {
  if (isS3Configured()) return "s3";
  return hasPostgres ? "pg" : "local";
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export async function storeResumeBlob(params: {
  hasPostgres: boolean;
  resumesDir: string;
  userId: string;
  resumeId: string;
  version: number;
  buffer: Buffer;
}): Promise<{
  storageDriver: ResumeStorageDriver;
  storageKey: string;
  pgBuffer: Buffer | null;
}> {
  const driver = resolveStorageDriver(params.hasPostgres);
  const safeUser = sanitizeSegment(params.userId);
  const safeId = sanitizeSegment(params.resumeId);

  if (driver === "s3") {
    const storageKey = `resumes/${safeUser}/${safeId}_v${params.version}.pdf`;
    const res = await s3SignedRequest({
      method: "PUT",
      key: storageKey,
      body: params.buffer,
      contentType: "application/pdf",
    });
    if (!res.ok) {
      throw new Error(`S3 resume upload failed (${res.status})`);
    }
    return { storageDriver: "s3", storageKey, pgBuffer: null };
  }

  if (driver === "local") {
    const fileName = `${safeUser}_${safeId}_v${params.version}.pdf`;
    const fullPath = path.join(params.resumesDir, fileName);
    fs.writeFileSync(fullPath, params.buffer);
    return { storageDriver: "local", storageKey: fullPath, pgBuffer: null };
  }

  return {
    storageDriver: "pg",
    storageKey: `pg://resumes/${safeUser}/${safeId}_v${params.version}`,
    pgBuffer: params.buffer,
  };
}

export async function loadResumeBlob(params: {
  storageDriver: ResumeStorageDriver;
  storageKey: string;
  pgBuffer?: Buffer | null;
}): Promise<Buffer | undefined> {
  if (params.pgBuffer && Buffer.isBuffer(params.pgBuffer) && params.pgBuffer.length > 0) {
    return params.pgBuffer;
  }
  if (params.storageDriver === "s3" && params.storageKey && isS3Configured()) {
    const res = await s3SignedRequest({ method: "GET", key: params.storageKey });
    if (!res.ok) return undefined;
    return Buffer.from(await res.arrayBuffer());
  }
  if (params.storageKey && fs.existsSync(params.storageKey)) {
    return fs.readFileSync(params.storageKey);
  }
  return undefined;
}

export async function removeResumeBlob(params: {
  storageDriver: ResumeStorageDriver;
  storageKey: string;
}): Promise<void> {
  if (params.storageDriver === "s3" && params.storageKey && isS3Configured()) {
    await s3SignedRequest({ method: "DELETE", key: params.storageKey }).catch(
      () => undefined
    );
    return;
  }
  if (
    params.storageDriver === "local" &&
    params.storageKey &&
    fs.existsSync(params.storageKey)
  ) {
    fs.unlinkSync(params.storageKey);
  }
}
