import crypto from "node:crypto";
import { AUTH_CONFIG } from "./config.js";

export interface EncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface JwtUserClaims {
  sub: string;
  email: string;
  name: string;
  role: string;
  exp?: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function encryptSecret(plaintext: string): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", AUTH_CONFIG.vaultKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    ciphertext: encrypted.toString("hex"),
  };
}

export function decryptSecret(blob: EncryptedBlob): string {
  const iv = Buffer.from(blob.iv, "hex");
  const tag = Buffer.from(blob.tag, "hex");
  const ciphertext = Buffer.from(blob.ciphertext, "hex");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    AUTH_CONFIG.vaultKey,
    iv
  );
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskSecret(value: string): string {
  if (value.length <= 8) return "••••••••";
  return `${value.slice(0, 4)}••••••••••••${value.slice(-4)}`;
}

function parseTtlSeconds(ttl: string): number {
  const m = /^(\d+)\s*([smhd]?)$/i.exec(ttl.trim());
  if (!m) return 86400;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === "d") return val * 86400;
  if (unit === "h") return val * 3600;
  if (unit === "m") return val * 60;
  return val;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

function signHs256(
  payload: Record<string, unknown>,
  secret: Uint8Array,
  ttl: string
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + parseTtlSeconds(ttl),
  };
  const headerB64 = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadB64 = toBase64Url(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  return `${headerB64}.${payloadB64}.${toBase64Url(sig)}`;
}

function verifyHs256(
  token: string,
  secret: Uint8Array
): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(fromBase64Url(headerB64).toString("utf8")) as {
    alg?: string;
  };
  if (header.alg !== "HS256") throw new Error("Unsupported JWT alg");

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = fromBase64Url(sigB64);
  if (
    expectedSig.length !== actualSig.length ||
    !crypto.timingSafeEqual(expectedSig, actualSig)
  ) {
    throw new Error("Invalid JWT signature");
  }

  const payload = JSON.parse(
    fromBase64Url(payloadB64).toString("utf8")
  ) as Record<string, unknown>;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === "number" && nowSec >= payload.exp) {
    throw new Error("JWT expired");
  }
  return payload;
}

export async function signAccessToken(claims: Omit<JwtUserClaims, "exp">) {
  return signHs256(
    {
      sub: claims.sub,
      email: claims.email,
      name: claims.name,
      role: claims.role,
    },
    AUTH_CONFIG.jwtSecret,
    AUTH_CONFIG.accessTtl
  );
}

export async function signRefreshToken(sub: string) {
  return signHs256(
    { sub, type: "refresh" },
    AUTH_CONFIG.refreshSecret,
    AUTH_CONFIG.refreshTtl
  );
}

export async function verifyAccessToken(token: string): Promise<JwtUserClaims> {
  const payload = verifyHs256(token, AUTH_CONFIG.jwtSecret);
  return {
    sub: String(payload.sub || ""),
    email: String(payload.email || ""),
    name: String(payload.name || ""),
    role: String(payload.role || "user"),
    exp: typeof payload.exp === "number" ? payload.exp : undefined,
  };
}

export async function verifyRefreshToken(token: string): Promise<string> {
  const payload = verifyHs256(token, AUTH_CONFIG.refreshSecret);
  if (payload.type !== "refresh" || !payload.sub) {
    throw new Error("Invalid refresh token");
  }
  return String(payload.sub);
}
