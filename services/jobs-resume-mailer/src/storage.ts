import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ResumeStorageDriver = "pg" | "local" | "s3" | "r2";

function hmac(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function encodeRfc3986Path(rawPath: string): string {
  return rawPath
    .split("/")
    .map((seg) =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
      )
    )
    .join("/");
}

export interface ObjectStorageConfig {
  driver: "r2" | "s3";
  bucket: string;
  region: string;
  accessKey: string;
  secretKey: string;
  endpointHost: string;
  endpointBasePath: string;
  pathStyle: boolean;
}

export function getObjectStorageConfig(): ObjectStorageConfig | null {
  const driverEnv = (process.env.STORAGE_DRIVER || "").toLowerCase();
  const bucket = process.env.R2_BUCKET || process.env.S3_BUCKET || "";
  const accessKey =
    process.env.R2_ACCESS_KEY_ID ||
    process.env.S3_ACCESS_KEY_ID ||
    process.env.AWS_ACCESS_KEY_ID ||
    "";
  const secretKey =
    process.env.R2_SECRET_ACCESS_KEY ||
    process.env.S3_SECRET_ACCESS_KEY ||
    process.env.AWS_SECRET_ACCESS_KEY ||
    "";
  const rawEndpoint = process.env.R2_ENDPOINT || process.env.S3_ENDPOINT || "";

  if (!bucket || !accessKey || !secretKey) return null;
  if (driverEnv && driverEnv !== "s3" && driverEnv !== "r2") return null;
  if (!driverEnv && !rawEndpoint && !process.env.S3_BUCKET) return null;

  const isR2 =
    driverEnv === "r2" ||
    (Boolean(process.env.R2_BUCKET) && !rawEndpoint.includes("supabase")) ||
    rawEndpoint.includes("r2.cloudflarestorage.com");
  const region =
    process.env.S3_REGION ||
    process.env.AWS_REGION ||
    (isR2 ? "auto" : "ap-south-1");

  if (rawEndpoint) {
    const normalizedUrl = new URL(
      /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `https://${rawEndpoint}`
    );
    return {
      driver: isR2 ? "r2" : "s3",
      bucket,
      region,
      accessKey,
      secretKey,
      endpointHost: normalizedUrl.host,
      endpointBasePath: normalizedUrl.pathname.replace(/\/+$/, ""),
      pathStyle: true,
    };
  }

  return {
    driver: "s3",
    bucket,
    region,
    accessKey,
    secretKey,
    endpointHost: `${bucket}.s3.${region}.amazonaws.com`,
    endpointBasePath: "",
    pathStyle: false,
  };
}

export function isObjectStorageEnabled(): boolean {
  return Boolean(getObjectStorageConfig());
}

export function buildScopedResumeKey(
  userId: string,
  resumeId: string,
  version: number
): string {
  return `resumes/${sanitizeSegment(userId)}/${sanitizeSegment(resumeId)}_v${version}.pdf`;
}

async function s3SignedRequest(params: {
  method: "PUT" | "GET" | "DELETE";
  key: string;
  body?: Buffer;
  contentType?: string;
}): Promise<Response> {
  const cfg = getObjectStorageConfig();
  if (!cfg) {
    throw new Error("Object storage (R2/S3) credentials are not configured.");
  }

  const cleanKey = params.key.replace(/^\/+/, "");
  const rawPath = cfg.pathStyle ? `/${cfg.bucket}/${cleanKey}` : `/${cleanKey}`;
  const objectPath = `${cfg.endpointBasePath}${rawPath}`;
  const encodedPath = encodeRfc3986Path(objectPath);
  const endpoint = `https://${cfg.endpointHost}${encodedPath}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.body || Buffer.alloc(0));

  const canonicalHeaders =
    `host:${cfg.endpointHost}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    params.method,
    encodedPath,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${cfg.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const authHeader =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(endpoint, {
    method: params.method,
    headers: {
      host: cfg.endpointHost,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      authorization: authHeader,
      ...(params.contentType ? { "content-type": params.contentType } : {}),
    },
    body: params.body ? new Uint8Array(params.body) : undefined,
    signal: AbortSignal.timeout(7000),
  });
}

export function createPresignedObjectUrl(params: {
  method: "PUT" | "GET";
  key: string;
  expiresSeconds?: number;
}): { url: string; driver: "r2" | "s3" } | null {
  const cfg = getObjectStorageConfig();
  if (!cfg) return null;

  const expires = Math.min(3600, Math.max(30, params.expiresSeconds || 120));
  const cleanKey = params.key.replace(/^\/+/, "");
  const rawPath = cfg.pathStyle ? `/${cfg.bucket}/${cleanKey}` : `/${cleanKey}`;
  const objectPath = `${cfg.endpointBasePath}${rawPath}`;
  const encodedPath = encodeRfc3986Path(objectPath);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

  const queryParams = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKey}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  });
  // Sort lexicographically for SigV4 canonical query string
  const sortedEntries = Array.from(queryParams.entries()).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  const canonicalQuery = sortedEntries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalRequest = [
    params.method,
    encodedPath,
    canonicalQuery,
    `host:${cfg.endpointHost}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${cfg.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  return {
    driver: cfg.driver,
    url: `https://${cfg.endpointHost}${encodedPath}?${canonicalQuery}&X-Amz-Signature=${signature}`,
  };
}

export function resolveStorageDriver(hasPostgres: boolean): ResumeStorageDriver {
  const cfg = getObjectStorageConfig();
  if (cfg) return cfg.driver;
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

  if (driver === "s3" || driver === "r2") {
    const storageKey = buildScopedResumeKey(params.userId, params.resumeId, params.version);
    try {
      const res = await s3SignedRequest({
        method: "PUT",
        key: storageKey,
        body: params.buffer,
        contentType: "application/pdf",
      });
      if (res.ok) {
        return { storageDriver: driver, storageKey, pgBuffer: null };
      }
      console.warn(
        `[storage] ${driver.toUpperCase()} PUT failed (${res.status}); falling back to ${params.hasPostgres ? "pg" : "local"}`
      );
    } catch (err) {
      console.warn(
        `[storage] ${driver.toUpperCase()} PUT error (${err instanceof Error ? err.message : "unknown"}); falling back`
      );
    }
    if (params.hasPostgres) {
      return {
        storageDriver: "pg",
        storageKey: `pg://resumes/${safeUser}/${safeId}_v${params.version}`,
        pgBuffer: params.buffer,
      };
    }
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
  if (
    (params.storageDriver === "s3" || params.storageDriver === "r2") &&
    params.storageKey &&
    isObjectStorageEnabled()
  ) {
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
  if (
    (params.storageDriver === "s3" || params.storageDriver === "r2") &&
    params.storageKey &&
    isObjectStorageEnabled()
  ) {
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
