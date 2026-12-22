import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) {
    const low = ip.toLowerCase();
    if (low === "::1" || low === "::" || low.startsWith("fe80:") || low.startsWith("fc") || low.startsWith("fd")) {
      return true;
    }
    if (low.startsWith("::ffff:")) {
      return isPrivateIpv4(low.slice(7));
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Disallowed protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    throw new Error(`Disallowed internal hostname: ${host}`);
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error(`Disallowed private IP: ${host}`);
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${host}`);
  }
  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new Error(`Host ${host} resolves to private IP ${r.address}`);
    }
  }
  return parsed;
}

export async function safeFetchText(
  rawUrl: string,
  options?: { timeoutMs?: number; headers?: Record<string, string>; maxBytes?: number }
): Promise<{ ok: boolean; status: number; text: string; finalUrl: string }> {
  const safeUrl = await assertSafePublicUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 8000);
  try {
    const res = await fetch(safeUrl.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "user-agent": "CadenceDiscoveryBot/1.0 (+https://cadence-automation.pages.dev)",
        ...(options?.headers || {}),
      },
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (loc) {
        const nextUrl = new URL(loc, safeUrl).toString();
        await assertSafePublicUrl(nextUrl);
        const res2 = await fetch(nextUrl, {
          method: "GET",
          redirect: "manual",
          headers: {
            "user-agent": "CadenceDiscoveryBot/1.0 (+https://cadence-automation.pages.dev)",
            ...(options?.headers || {}),
          },
          signal: controller.signal,
        });
        const buf2 = await res2.text();
        return {
          ok: res2.ok,
          status: res2.status,
          text: buf2.slice(0, options?.maxBytes ?? 350_000),
          finalUrl: nextUrl,
        };
      }
    }
    const buf = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      text: buf.slice(0, options?.maxBytes ?? 350_000),
      finalUrl: safeUrl.toString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeDomain(input: string): string {
  const clean = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split(":")[0];
  return clean;
}

export function normalizeJobTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\b(intern|internship|trainee|fresher|junior|jr|remote|india)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeCanonicalJobHash(
  companyDomain: string,
  title: string,
  location: string
): string {
  const key = [
    normalizeDomain(companyDomain),
    normalizeJobTitle(title) || title.toLowerCase().trim(),
    location.toLowerCase().split(",")[0].trim(),
  ].join("|");
  return crypto.createHash("sha256").update(key).digest("hex");
}

export function timingSafeEqualSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
