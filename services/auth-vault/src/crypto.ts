import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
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

export async function signAccessToken(claims: Omit<JwtUserClaims, "exp">) {
  return new SignJWT({
    email: claims.email,
    name: claims.name,
    role: claims.role,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(AUTH_CONFIG.accessTtl)
    .sign(AUTH_CONFIG.jwtSecret);
}

export async function signRefreshToken(sub: string) {
  return new SignJWT({ type: "refresh" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(AUTH_CONFIG.refreshTtl)
    .sign(AUTH_CONFIG.refreshSecret);
}

export async function verifyAccessToken(token: string): Promise<JwtUserClaims> {
  const { payload } = await jwtVerify(token, AUTH_CONFIG.jwtSecret);
  return {
    sub: String(payload.sub || ""),
    email: String(payload.email || ""),
    name: String(payload.name || ""),
    role: String(payload.role || "user"),
    exp: payload.exp,
  };
}

export async function verifyRefreshToken(token: string): Promise<string> {
  const { payload } = await jwtVerify(token, AUTH_CONFIG.refreshSecret);
  if (payload.type !== "refresh" || !payload.sub) {
    throw new Error("Invalid refresh token");
  }
  return String(payload.sub);
}
