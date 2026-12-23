import crypto from "node:crypto";
import { LINKEDIN_CONFIG } from "./config.js";

function b64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function unb64url(input: string): string {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  return Buffer.from(
    input.replace(/-/g, "+").replace(/_/g, "/") + pad,
    "base64"
  ).toString("utf8");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(derived, "hex"));
}

export function signJwt(payload: { sub: string; email: string }, ttlSec = 7 * 86400): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec }));
  const sig = b64url(
    crypto
      .createHmac("sha256", LINKEDIN_CONFIG.jwtSecret)
      .update(`${header}.${body}`)
      .digest()
  );
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string): { sub: string; email: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = b64url(
    crypto
      .createHmac("sha256", LINKEDIN_CONFIG.jwtSecret)
      .update(`${header}.${body}`)
      .digest()
  );
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(unb64url(body)) as { sub?: string; email?: string; exp?: number };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { sub: parsed.sub, email: parsed.email || "" };
  } catch {
    return null;
  }
}

export function hashPairingToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generatePairingToken(): string {
  return `li_pair_${crypto.randomBytes(18).toString("hex")}`;
}

const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let cachedJwks: { keys: Record<string, unknown>[]; expiresAt: number } | null = null;

async function getFirebaseJwkByKid(kid: string): Promise<Record<string, unknown> | undefined> {
  const now = Date.now();
  if (!cachedJwks || now > cachedJwks.expiresAt) {
    const res = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error("Failed to fetch Firebase JWKS");
    const body = (await res.json()) as { keys?: Record<string, unknown>[] };
    cachedJwks = {
      keys: Array.isArray(body.keys) ? body.keys : [],
      expiresAt: now + 3600_000,
    };
  }
  let match = cachedJwks.keys.find((k) => k.kid === kid);
  if (!match) {
    const res = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const body = (await res.json()) as { keys?: Record<string, unknown>[] };
      cachedJwks = {
        keys: Array.isArray(body.keys) ? body.keys : [],
        expiresAt: now + 3600_000,
      };
      match = cachedJwks.keys.find((k) => k.kid === kid);
    }
  }
  return match;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ uid: string; email: string; name: string } | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || !projectId) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(unb64url(headerB64)) as { alg?: string; kid?: string };
    if (header.alg !== "RS256" || !header.kid) return null;

    const jwk = await getFirebaseJwkByKid(header.kid);
    if (!jwk) return null;

    const publicKey = crypto.createPublicKey({
      key: jwk as crypto.JsonWebKeyInput["key"],
      format: "jwk",
    });
    const sigPad = sigB64.length % 4 === 0 ? "" : "=".repeat(4 - (sigB64.length % 4));
    const sigBuf = Buffer.from(sigB64.replace(/-/g, "+").replace(/_/g, "/") + sigPad, "base64");
    const ok = crypto.verify("RSA-SHA256", Buffer.from(`${headerB64}.${payloadB64}`), publicKey, sigBuf);
    if (!ok) return null;

    const payload = JSON.parse(unb64url(payloadB64)) as Record<string, unknown>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || nowSec >= payload.exp) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (payload.aud !== projectId) return null;

    const uid = String(payload.sub || payload.user_id || "").trim();
    if (!uid) return null;
    const email = String(payload.email || `${uid}@firebase.local`).toLowerCase().trim();
    const name = String(payload.name || email.split("@")[0] || "User").trim();
    return { uid, email, name };
  } catch {
    return null;
  }
}
