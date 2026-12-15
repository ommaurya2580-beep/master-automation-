import crypto from "node:crypto";

const CORP_SUFFIXES =
  /\b(private|pvt|limited|ltd|incorporated|inc|llc|llp|corp|corporation|technologies|technology|tech|software|solutions|labs|systems|group|india|global)\b/gi;

export function normalizeCompanyName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(CORP_SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeDomain(rawUrlOrDomain: string): string {
  const clean = rawUrlOrDomain.trim().toLowerCase();
  if (!clean) return "";
  let host = clean;
  try {
    const parsed = new URL(clean.includes("://") ? clean : `https://${clean}`);
    host = parsed.hostname.toLowerCase();
  } catch {
    host = clean.split("/")[0].split("?")[0];
  }
  return host.replace(/^(?:www|careers|jobs|apply|talent|boards)\./, "");
}

export function canonicalizeJobUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const dropParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "ref",
      "source",
      "gh_src",
      "lever-source",
      "fbclid",
      "gclid",
      "ashby_jid",
    ];
    for (const p of dropParams) {
      u.searchParams.delete(p);
    }
    const qs = u.searchParams.toString();
    const cleanPath = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.hostname.toLowerCase()}${cleanPath}${qs ? `?${qs}` : ""}`;
  } catch {
    return rawUrl.trim();
  }
}

export function normalizeJobTitle(rawTitle: string): string {
  const tokens = rawTitle
    .toLowerCase()
    .replace(/\((?:remote|hybrid|onsite|india|paid|unpaid|fresher|202\d)[^)]*\)/gi, " ")
    .replace(/[^a-z0-9+.#\s]/g, " ")
    .replace(/\b(urgency|urgent|immediate|hiring|opening|position|role|fresher|freshers)\b/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return Array.from(new Set(tokens)).sort().join(" ");
}

export function normalizeLocationKey(rawLocation: string): string {
  const s = rawLocation.toLowerCase().trim();
  if (!s) return "any";
  if (s.includes("remote") || s.includes("anywhere") || s.includes("wfh")) return "remote";
  if (s.includes("bengaluru") || s.includes("bangalore")) return "bengaluru";
  if (s.includes("delhi") || s.includes("ncr") || s.includes("noida") || s.includes("gurgaon") || s.includes("gurugram")) {
    return "delhi-ncr";
  }
  if (s.includes("mumbai")) return "mumbai";
  if (s.includes("hyderabad")) return "hyderabad";
  if (s.includes("pune")) return "pune";
  if (s.includes("chennai")) return "chennai";
  return s.replace(/[^a-z0-9]/g, "").slice(0, 24) || "any";
}

export function computeJobHash(params: {
  companyDomainOrName: string;
  title: string;
  location: string;
}): string {
  const domainKey =
    normalizeDomain(params.companyDomainOrName) ||
    normalizeCompanyName(params.companyDomainOrName);
  const titleKey = normalizeJobTitle(params.title);
  const locKey = normalizeLocationKey(params.location);
  return crypto
    .createHash("sha256")
    .update(`${domainKey}|${titleKey}|${locKey}`)
    .digest("hex");
}

function toTrigrams(text: string): Set<string> {
  const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const out = new Set<string>();
  if (clean.length < 3) {
    if (clean) out.add(clean);
    return out;
  }
  for (let i = 0; i <= clean.length - 3; i++) {
    out.add(clean.slice(i, i + 3));
  }
  return out;
}

export function trigramSimilarity(textA: string, textB: string): number {
  const a = toTrigrams(textA.slice(0, 1200));
  const b = toTrigrams(textB.slice(0, 1200));
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}
