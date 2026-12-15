import dns from "node:dns";
import net from "node:net";

/**
 * Checks whether an IPv4/IPv6 address points to loopback, private RFC1918,
 * link-local, cloud metadata, or reserved space (SSRF protection).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, "").trim().toLowerCase();
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata (169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    return false;
  }

  return true;
}

export async function validatePublicHttpUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid URL syntax." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Embedded credentials in URL are not permitted." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: `Blocked restricted host (${host}).` };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: `Blocked private or metadata IP (${host}).` };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await Promise.race([
      dns.promises.lookup(host, { all: true }),
      new Promise<never>((_, rej) =>
        setTimeout(() => rej(new Error("DNS timeout")), 2500)
      ),
    ]);
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: false, error: `Domain resolution returned no records (${host}).` };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          error: `Blocked private DNS resolution (${rec.address}) for ${host}.`,
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : `Unable to resolve public host (${host}).`,
    };
  }

  return { ok: true, url: parsed };
}

/**
 * Fetch wrapper with SSRF protection, bounded timeout, and safe redirect checking.
 */
export async function safePublicFetch(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    maxRedirects?: number;
  } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 4000;
  const maxRedirects = options.maxRedirects ?? 3;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validatePublicHttpUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`SSRF Guard: ${check.error}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(check.url.toString(), {
        method: options.method || "GET",
        headers: {
          "user-agent": "CadenceCareerCrawler/2.0 (+https://cadence-automation.vercel.app)",
          ...(options.headers || {}),
        },
        body: options.body,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === maxRedirects) {
          throw new Error(`Blocked or excessive redirect (${res.status}) at ${check.url.hostname}`);
        }
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error("Exceeded safe redirect limit.");
}
