import dns from "node:dns";
import { normalizeDomain } from "./dedup.js";

export type ContactVerificationStatus =
  | "verified_public"
  | "mx_verified"
  | "domain_valid"
  | "mailbox_unknown"
  | "risky_contact"
  | "invalid_or_bounced"
  | "no_public_contact";

export interface ExtractedPublicContact {
  email: string;
  recruiterName: string;
  designation: string;
  sourceUrl: string;
  discoveryMethod:
    | "job_description"
    | "official_careers"
    | "official_contact"
    | "official_about_team";
  evidenceSnippet: string;
  isOfficialDomain: boolean;
}

export interface ContactVerifyResult {
  email: string;
  status: ContactVerificationStatus;
  details: {
    syntaxValid: boolean;
    domainValid: boolean;
    mxRecordValid: boolean;
    mxHosts: string[];
    mailboxStatus: "unknown" | "risky" | "suppressed" | "invalid";
    reason: string;
  };
}

const EMAIL_RE = /\b([a-zA-Z0-9._%+-]{2,64}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,16})\b/g;
const RISKY_LOCAL_PREFIXES = [
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "mailer-daemon",
  "postmaster",
  "bounce",
  "notifications",
  "automated",
  "security",
  "privacy",
  "legal",
  "compliance",
  "dpo",
  "abuse",
  "dmca",
  "support",
  "help",
  "billing",
  "sales",
  "marketing",
  "pr",
  "press",
  "media",
  "publicrelations",
  "partnerships",
  "feedback",
  "trust",
  "safety",
  "bugbounty",
  "vuln",
  "accommodations",
  "candidate-accommodations",
  "accessibility",
  "disability",
  "eeo",
  "diversity",
  "inclusion",
  "candidate-privacy",
  "talent-privacy",
  "payroll",
  "invoice",
  "hris",
  "unsubscribe",
];
const RISKY_LOCAL_SUBSTRINGS = [
  "accommodation",
  "accessibility",
  "disabilit",
  "privacy",
  "compliance",
  "legal",
  "security",
  "bugbounty",
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "mailer-daemon",
  "postmaster",
  "bounce",
  "unsubscribe",
  "billing",
  "invoice",
  "payroll",
  "support",
  "helpdesk",
  "feedback",
];
const NON_RECRUITING_CONTEXT_RE =
  /\b(accommodations?|disabilit(?:y|ies)|reasonable accommodation|equal opportunity|eeo|accessibility|privacy policy|privacy notice|data subject|gdpr|ccpa|opt[- ]?out|unsubscribe|bug bounty|security vulnerability|customer support)\b/i;

const GENERIC_NON_HIRING_PREFIXES = [
  "info",
  "hello",
  "contact",
  "enquiries",
  "inquiry",
  "office",
  "admin",
];
const RECRUITING_INTENT_RE =
  /\b(career|careers|job|jobs|hiring|intern|internship|recruit|recruiting|talent|resume|cv|apply|application|fellowship|openings|positions|join our team)\b/i;

export function isRiskyOutreachAddress(email: string, contextText = "", method?: string): boolean {
  const clean = email.trim().toLowerCase();
  if (!clean || !clean.includes("@")) return true;
  const [localPart, domainPart] = clean.split("@");
  if (!localPart || !domainPart) return true;
  if (RISKY_LOCAL_PREFIXES.some((p) => localPart.startsWith(p))) return true;
  if (RISKY_LOCAL_SUBSTRINGS.some((sub) => localPart.includes(sub))) return true;
  if (contextText && NON_RECRUITING_CONTEXT_RE.test(contextText)) return true;
  if (
    GENERIC_NON_HIRING_PREFIXES.some((p) => localPart === p || localPart.startsWith(`${p}.`)) &&
    method !== "job_description" &&
    method !== "official_careers" &&
    !RECRUITING_INTENT_RE.test(contextText)
  ) {
    return true;
  }
  return false;
}
const DISPOSABLE_OR_PLACEHOLDER_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "yopmail.com",
  "10minutemail.com",
  "sentry.io",
  "wixpress.com",
]);

function stripHtmlToLines(htmlOrText: string): string[] {
  return htmlOrText
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|td|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function inferRoleMetadataFromSnippet(snippet: string): {
  recruiterName: string;
  designation: string;
} {
  let designation = "";
  if (/talent\s+acquisition/i.test(snippet)) designation = "Talent Acquisition";
  else if (/technical\s+recruiter/i.test(snippet)) designation = "Technical Recruiter";
  else if (/hiring\s+manager/i.test(snippet)) designation = "Hiring Manager";
  else if (/people\s+ops|human\s+resources|\bhr\b/i.test(snippet)) designation = "HR / People Ops";
  else if (/recruiter|recruiting/i.test(snippet)) designation = "Recruiter";

  let recruiterName = "";
  const nameMatch = snippet.match(
    /(?:contact|reach\s+out\s+to|attn:?|recruiter:?|hr:?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/
  );
  if (nameMatch?.[1]) {
    recruiterName = nameMatch[1].trim();
  }
  return { recruiterName, designation };
}

/**
 * Extracts ONLY explicitly published email contacts from HTML or plain JD text.
 * NEVER guesses or constructs addresses like `careers@domain.com`.
 */
export function extractPublicContactsFromHtmlOrText(params: {
  content: string;
  sourceUrl: string;
  companyDomain?: string;
  method: ExtractedPublicContact["discoveryMethod"];
}): ExtractedPublicContact[] {
  const { content, sourceUrl, companyDomain = "", method } = params;
  if (!content) return [];

  const normCompanyDomain = normalizeDomain(companyDomain || sourceUrl);
  const found = new Map<string, ExtractedPublicContact>();

  // Priority 1: Explicit mailto: links in HTML
  const mailtoRe = /href=["']mailto:([^"'?#]+)(?:\?[^"']*)?["'][^>]*>([^<]{0,120})/gi;
  for (const m of content.matchAll(mailtoRe)) {
    const email = (m[1] || "").trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) {
      EMAIL_RE.lastIndex = 0;
      continue;
    }
    EMAIL_RE.lastIndex = 0;
    const anchorText = (m[2] || "").replace(/\s+/g, " ").trim();
    if (isRiskyOutreachAddress(email, anchorText, method)) continue;
    const emailDomain = normalizeDomain(email.split("@")[1] || "");
    const { recruiterName, designation } = inferRoleMetadataFromSnippet(anchorText);
    if (!found.has(email)) {
      found.set(email, {
        email,
        recruiterName,
        designation,
        sourceUrl,
        discoveryMethod: method,
        evidenceSnippet: (anchorText || `mailto:${email}`).slice(0, 180),
        isOfficialDomain: Boolean(normCompanyDomain && emailDomain === normCompanyDomain),
      });
    }
  }

  // Priority 2: Visible published emails in cleaned lines
  const lines = stripHtmlToLines(content);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const matches = Array.from(line.matchAll(EMAIL_RE));
    for (const m of matches) {
      const email = (m[1] || "").trim().toLowerCase();
      const domainPart = email.split("@")[1] || "";
      if (DISPOSABLE_OR_PLACEHOLDER_DOMAINS.has(domainPart)) continue;
      if (/\.(png|jpg|jpeg|svg|webp|gif|css|js)$/i.test(email)) continue;

      const context = [lines[i - 1] || "", line, lines[i + 1] || ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (isRiskyOutreachAddress(email, context, method)) continue;
      const emailDomain = normalizeDomain(domainPart);
      const { recruiterName, designation } = inferRoleMetadataFromSnippet(context);
      if (!found.has(email)) {
        found.set(email, {
          email,
          recruiterName,
          designation,
          sourceUrl,
          discoveryMethod: method,
          evidenceSnippet: context.slice(0, 180),
          isOfficialDomain: Boolean(normCompanyDomain && emailDomain === normCompanyDomain),
        });
      }
    }
  }

  // Rank official domain + hiring/talent/recruiter addresses first (never guessed!)
  return Array.from(found.values()).sort((a, b) => {
    const score = (c: ExtractedPublicContact) => {
      let s = 0;
      if (c.isOfficialDomain) s += 10;
      if (/talent|recruit|hiring|career|jobs|hr|people|intern/i.test(c.email)) s += 6;
      if (c.designation) s += 3;
      if (RISKY_LOCAL_PREFIXES.some((p) => c.email.startsWith(p))) s -= 15;
      return s;
    };
    return score(b) - score(a);
  });
}

/**
 * Honest 6-state contact verification using syntax, risky rules, suppression check, and DNS MX lookup.
 * Note: DNS MX validates domain routing ONLY; individual mailbox existence remains `unknown`.
 */
export async function verifyContactEmail(params: {
  email: string;
  isPublishedPublicly: boolean;
  isOfficialDomain?: boolean;
  suppressedEmails?: Set<string>;
  suppressedDomains?: Set<string>;
}): Promise<ContactVerifyResult> {
  const email = params.email.trim().toLowerCase();
  if (!email) {
    return {
      email: "",
      status: "no_public_contact",
      details: {
        syntaxValid: false,
        domainValid: false,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "invalid",
        reason: "No public contact email published for this opportunity.",
      },
    };
  }

  const syntaxOk =
    email.length <= 254 &&
    /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email) &&
    !email.includes("..");
  if (!syntaxOk) {
    return {
      email,
      status: "invalid_or_bounced",
      details: {
        syntaxValid: false,
        domainValid: false,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "invalid",
        reason: "Failed strict RFC email syntax check.",
      },
    };
  }

  const [localPart, domainPart] = email.split("@");
  const normDomain = normalizeDomain(domainPart);

  if (
    params.suppressedEmails?.has(email) ||
    params.suppressedDomains?.has(normDomain)
  ) {
    return {
      email,
      status: "invalid_or_bounced",
      details: {
        syntaxValid: true,
        domainValid: false,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "suppressed",
        reason: "Recipient email or domain is present in suppression/opt-out list.",
      },
    };
  }

  if (
    isRiskyOutreachAddress(email) ||
    DISPOSABLE_OR_PLACEHOLDER_DOMAINS.has(domainPart) ||
    DISPOSABLE_OR_PLACEHOLDER_DOMAINS.has(normDomain)
  ) {
    return {
      email,
      status: "risky_contact",
      details: {
        syntaxValid: true,
        domainValid: !DISPOSABLE_OR_PLACEHOLDER_DOMAINS.has(domainPart),
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "risky",
        reason: "Automated/noreply or disposable address is not suitable for outreach.",
      },
    };
  }

  let mxHosts: string[] = [];
  let domainExists = false;
  let dnsTimedOut = false;

  try {
    const mxRecords = await Promise.race([
      dns.promises.resolveMx(domainPart),
      new Promise<never>((_, rej) =>
        setTimeout(() => rej(new Error("DNS_TIMEOUT")), 2500)
      ),
    ]);
    mxHosts = mxRecords
      .sort((a, b) => a.priority - b.priority)
      .map((r) => r.exchange)
      .filter(Boolean)
      .slice(0, 5);
    if (mxHosts.length > 0) domainExists = true;
  } catch (err) {
    const code = (err as { code?: string; message?: string })?.code || "";
    if ((err as Error)?.message === "DNS_TIMEOUT") {
      dnsTimedOut = true;
    } else if (code !== "ENOTFOUND" && code !== "ENODATA") {
      // Try A-record check for domain validity even without explicit MX
    }
  }

  if (!domainExists && !dnsTimedOut) {
    try {
      const ips = await Promise.race([
        dns.promises.resolve4(domainPart),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error("DNS_TIMEOUT")), 1500)
        ),
      ]);
      if (ips.length > 0) domainExists = true;
    } catch {
      // No A record
    }
  }

  if (dnsTimedOut) {
    return {
      email,
      status: "mailbox_unknown",
      details: {
        syntaxValid: true,
        domainValid: true,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "unknown",
        reason: "Syntax valid; DNS lookup timed out (mailbox verification unknown).",
      },
    };
  }

  if (!domainExists) {
    return {
      email,
      status: "invalid_or_bounced",
      details: {
        syntaxValid: true,
        domainValid: false,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "invalid",
        reason: `Domain "${domainPart}" does not resolve via DNS.`,
      },
    };
  }

  if (mxHosts.length === 0) {
    return {
      email,
      status: "domain_valid",
      details: {
        syntaxValid: true,
        domainValid: true,
        mxRecordValid: false,
        mxHosts: [],
        mailboxStatus: "unknown",
        reason: "Domain resolves via DNS A record, but no MX records found.",
      },
    };
  }

  if (!params.isPublishedPublicly) {
    return {
      email,
      status: "domain_valid",
      details: {
        syntaxValid: true,
        domainValid: true,
        mxRecordValid: true,
        mxHosts,
        mailboxStatus: "unknown",
        reason:
          "MX record valid, but not backed by an explicit public hiring source page (MX-only sends disabled).",
      },
    };
  }

  if (params.isPublishedPublicly && params.isOfficialDomain) {
    return {
      email,
      status: "verified_public",
      details: {
        syntaxValid: true,
        domainValid: true,
        mxRecordValid: true,
        mxHosts,
        mailboxStatus: "unknown",
        reason:
          "Published on official company/career source + DNS MX verified (individual mailbox existence not probed).",
      },
    };
  }

  if (params.isPublishedPublicly) {
    return {
      email,
      status: "verified_public",
      details: {
        syntaxValid: true,
        domainValid: true,
        mxRecordValid: true,
        mxHosts,
        mailboxStatus: "unknown",
        reason:
          "Explicitly published on a verified public hiring post + DNS MX verified.",
      },
    };
  }

  return {
    email,
    status: "mx_verified",
    details: {
      syntaxValid: true,
      domainValid: true,
      mxRecordValid: true,
      mxHosts,
      mailboxStatus: "unknown",
      reason:
        "Syntax valid and domain MX verified; individual mailbox existence unknown (no SMTP probing performed).",
    },
  };
}
