import dns from "node:dns/promises";
import type { ContactRecord } from "./types.js";

export type MxLookupFn = (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;

const STRICT_EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const BLOCKED_PREFIXES = ["sales", "support", "noreply", "no-reply", "marketing", "billing", "abuse"];
const DISPOSABLE_OR_INVALID_DOMAINS = new Set(["example.com", "example.org", "test.com", "localhost"]);

async function defaultResolveMx(domain: string) {
  return dns.resolveMx(domain);
}

export async function verifyPublicContact(params: {
  rawEmail: string;
  sourceUrl: string;
  evidenceSnippet?: string;
  mxLookup?: MxLookupFn;
}): Promise<{
  email: string;
  verificationStatus: ContactRecord["verificationStatus"];
  mxHost: string;
  isRoleBlocked: boolean;
  sourceUrl: string;
  evidenceSnippet: string;
}> {
  const email = params.rawEmail.trim().toLowerCase();
  const sourceUrl = params.sourceUrl.trim();
  const evidenceSnippet = (params.evidenceSnippet || `Publicly listed at ${sourceUrl}`).slice(0, 300);

  // Stage 1: Syntax Check
  if (!STRICT_EMAIL_RE.test(email)) {
    return {
      email,
      verificationStatus: "syntax_valid",
      mxHost: "",
      isRoleBlocked: true,
      sourceUrl,
      evidenceSnippet,
    };
  }

  const [localPart, domain] = email.split("@");
  if (!domain || DISPOSABLE_OR_INVALID_DOMAINS.has(domain)) {
    return {
      email,
      verificationStatus: "not_found",
      mxHost: "",
      isRoleBlocked: true,
      sourceUrl,
      evidenceSnippet,
    };
  }

  // Stage 2: Role-Prefix Filter (Sales/Support/NoReply blocked)
  const isRoleBlocked = BLOCKED_PREFIXES.some(
    (p) => localPart === p || localPart.startsWith(`${p}.`)
  );
  if (isRoleBlocked) {
    return {
      email,
      verificationStatus: "sales_only",
      mxHost: "",
      isRoleBlocked: true,
      sourceUrl,
      evidenceSnippet,
    };
  }

  // Stage 3-6: Domain + DNS MX Check (never assumes mailbox exists without verified public source)
  const lookup = params.mxLookup ?? defaultResolveMx;
  let mxHost = "";
  try {
    const records = await lookup(domain);
    if (records && records.length > 0) {
      const sorted = [...records].sort((a, b) => a.priority - b.priority);
      mxHost = sorted[0].exchange || "";
    }
  } catch {
    return {
      email,
      verificationStatus: sourceUrl ? "domain_valid" : "syntax_valid",
      mxHost: "",
      isRoleBlocked: false,
      sourceUrl,
      evidenceSnippet,
    };
  }

  if (mxHost) {
    // Publicly evidenced + valid MX record
    return {
      email,
      verificationStatus: sourceUrl ? "verified_public" : "mx_verified",
      mxHost,
      isRoleBlocked: false,
      sourceUrl,
      evidenceSnippet,
    };
  }

  return {
    email,
    verificationStatus: "domain_valid",
    mxHost: "",
    isRoleBlocked: false,
    sourceUrl,
    evidenceSnippet,
  };
}
