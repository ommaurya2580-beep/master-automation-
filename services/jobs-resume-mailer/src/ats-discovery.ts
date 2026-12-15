import { canonicalizeJobUrl, normalizeCompanyName, normalizeDomain } from "./dedup.js";
import { safePublicFetch } from "./security-net.js";
import type { ExtractedPublicContact } from "./contact-verifier.js";
import { extractPublicContactsFromHtmlOrText } from "./contact-verifier.js";
import type { JobSource, WorkMode } from "./store.js";

export type AtsProvider = "greenhouse" | "lever" | "ashby" | "workable" | "";

export interface DiscoveredAtsTarget {
  provider: Exclude<AtsProvider, "">;
  slug: string;
  companyName: string;
  companyDomain: string;
  careersUrl: string;
}

export interface DiscoveredJobCandidate {
  role: string;
  company: string;
  companyDomain: string;
  location: string;
  workMode: WorkMode;
  stipend: string;
  opportunityType: "internship" | "fulltime";
  source: JobSource;
  sourceUrl: string;
  applyUrl: string;
  atsProvider: AtsProvider;
  atsJobId: string;
  techStack: string[];
  jdSummary: string;
  jdRawText: string;
  publishedAt: string;
  sourceConfidence: number;
  discoveredContacts: ExtractedPublicContact[];
}

export const TECH_STACK_DICTIONARY = [
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Node.js",
  "Fastify",
  "Express",
  "Python",
  "FastAPI",
  "Django",
  "Flask",
  "Java",
  "Spring Boot",
  "Go",
  "Rust",
  "C++",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Docker",
  "Kubernetes",
  "AWS",
  "GCP",
  "GraphQL",
  "REST API",
  "Tailwind CSS",
  "Linux",
  "Git",
  "PyTorch",
  "TensorFlow",
];

// Curated public ATS seeds (actual availability verified live at fetch time; never fabricated)
export const PUBLIC_ATS_SEEDS: DiscoveredAtsTarget[] = [
  { provider: "ashby", slug: "linear", companyName: "Linear", companyDomain: "linear.app", careersUrl: "https://linear.app/careers" },
  { provider: "greenhouse", slug: "vercel", companyName: "Vercel", companyDomain: "vercel.com", careersUrl: "https://vercel.com/careers" },
  { provider: "greenhouse", slug: "stripe", companyName: "Stripe", companyDomain: "stripe.com", careersUrl: "https://stripe.com/jobs" },
  { provider: "greenhouse", slug: "postman", companyName: "Postman", companyDomain: "postman.com", careersUrl: "https://www.postman.com/company/careers/" },
  { provider: "greenhouse", slug: "figma", companyName: "Figma", companyDomain: "figma.com", careersUrl: "https://www.figma.com/careers/" },
  { provider: "greenhouse", slug: "anthropic", companyName: "Anthropic", companyDomain: "anthropic.com", careersUrl: "https://www.anthropic.com/careers" },
  { provider: "greenhouse", slug: "discord", companyName: "Discord", companyDomain: "discord.com", careersUrl: "https://discord.com/careers" },
  { provider: "greenhouse", slug: "coinbase", companyName: "Coinbase", companyDomain: "coinbase.com", careersUrl: "https://www.coinbase.com/careers" },
  { provider: "lever", slug: "palantir", companyName: "Palantir", companyDomain: "palantir.com", careersUrl: "https://www.palantir.com/careers/" },
  { provider: "ashby", slug: "perplexity", companyName: "Perplexity", companyDomain: "perplexity.ai", careersUrl: "https://www.perplexity.ai/hub/careers" },
];

const circuitState = new Map<string, { failures: number; openUntil: number }>();

export function isCircuitOpen(hostKey: string): boolean {
  const rec = circuitState.get(hostKey);
  if (!rec) return false;
  if (Date.now() > rec.openUntil) {
    circuitState.delete(hostKey);
    return false;
  }
  return rec.failures >= 5;
}

export function recordHostResult(hostKey: string, ok: boolean): void {
  if (ok) {
    circuitState.delete(hostKey);
    return;
  }
  const cur = circuitState.get(hostKey) || { failures: 0, openUntil: 0 };
  const failures = cur.failures + 1;
  circuitState.set(hostKey, {
    failures,
    openUntil: failures >= 5 ? Date.now() + 15 * 60_000 : 0,
  });
}

export function extractTechStackFromText(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const kw of TECH_STACK_DICTIONARY) {
    if (lower.includes(kw.toLowerCase())) hits.push(kw);
    if (hits.length >= 10) break;
  }
  return hits;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectWorkMode(text: string): WorkMode {
  const lower = text.toLowerCase();
  if (/\bremote\b/.test(lower)) return "remote";
  if (/\bhybrid\b/.test(lower)) return "hybrid";
  if (/\bon-?site\b|\bin-?office\b/.test(lower)) return "onsite";
  return "any";
}

export function detectOpportunityType(title: string, desc: string): "internship" | "fulltime" {
  const combined = `${title} ${desc.slice(0, 400)}`;
  if (/\b(intern|internship|trainee|apprentice|co-?op)\b/i.test(combined)) {
    return "internship";
  }
  return "fulltime";
}

export function detectAtsFromHtml(html: string, pageUrl: string): DiscoveredAtsTarget[] {
  const found: DiscoveredAtsTarget[] = [];
  const companyDomain = normalizeDomain(pageUrl);
  const companyName = normalizeCompanyName(companyDomain.split(".")[0] || "Company") || "Company";

  const ghMatch = html.match(/boards(?:-api)?\.greenhouse\.io\/(?:v1\/boards\/)?([a-zA-Z0-9_-]+)/i);
  if (ghMatch?.[1]) {
    found.push({
      provider: "greenhouse",
      slug: ghMatch[1].toLowerCase(),
      companyName,
      companyDomain,
      careersUrl: pageUrl,
    });
  }

  const leverMatch = html.match(/jobs\.(?:eu\.)?lever\.co\/([a-zA-Z0-9_-]+)/i);
  if (leverMatch?.[1]) {
    found.push({
      provider: "lever",
      slug: leverMatch[1].toLowerCase(),
      companyName,
      companyDomain,
      careersUrl: pageUrl,
    });
  }

  const ashbyMatch = html.match(/jobs\.ashbyhq\.com\/([a-zA-Z0-9_.-]+)/i);
  if (ashbyMatch?.[1]) {
    found.push({
      provider: "ashby",
      slug: ashbyMatch[1].toLowerCase(),
      companyName,
      companyDomain,
      careersUrl: pageUrl,
    });
  }

  return found;
}

export async function fetchGreenhouseBoard(
  target: DiscoveredAtsTarget
): Promise<DiscoveredJobCandidate[]> {
  const hostKey = `greenhouse:${target.slug}`;
  if (isCircuitOpen(hostKey)) return [];
  try {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.slug)}/jobs?content=true`;
    const res = await safePublicFetch(url, { timeoutMs: 3800 });
    if (!res.ok) {
      recordHostResult(hostKey, res.status === 404);
      return [];
    }
    recordHostResult(hostKey, true);
    const data = (await res.json()) as {
      jobs?: {
        id?: number | string;
        title?: string;
        absolute_url?: string;
        location?: { name?: string };
        content?: string;
        updated_at?: string;
      }[];
    };

    const out: DiscoveredJobCandidate[] = [];
    for (const j of data.jobs || []) {
      if (!j.title || !j.absolute_url) continue;
      if (!/\b(software|developer|engineer|intern|backend|frontend|full[- ]?stack|python|java|react|node|devops|cloud|data|ai|ml)\b/i.test(j.title)) {
        continue;
      }
      const rawHtml = j.content || "";
      const plain = stripHtml(rawHtml);
      const loc = j.location?.name || "Global / Remote";
      const contacts = extractPublicContactsFromHtmlOrText({
        content: rawHtml || plain,
        sourceUrl: j.absolute_url,
        companyDomain: target.companyDomain,
        method: "job_description",
      });
      out.push({
        role: j.title.trim(),
        company: target.companyName,
        companyDomain: target.companyDomain,
        location: loc,
        workMode: detectWorkMode(`${loc} ${plain.slice(0, 400)}`),
        stipend: "As per company policy",
        opportunityType: detectOpportunityType(j.title, plain),
        source: "Startup Career",
        sourceUrl: canonicalizeJobUrl(j.absolute_url),
        applyUrl: j.absolute_url,
        atsProvider: "greenhouse",
        atsJobId: String(j.id || ""),
        techStack: extractTechStackFromText(`${j.title} ${plain.slice(0, 2000)}`),
        jdSummary: plain.slice(0, 500) || `${j.title} at ${target.companyName} (Greenhouse).`,
        jdRawText: plain.slice(0, 4000),
        publishedAt: j.updated_at || "",
        sourceConfidence: 95,
        discoveredContacts: contacts,
      });
      if (out.length >= 25) break;
    }
    return out;
  } catch {
    recordHostResult(hostKey, false);
    return [];
  }
}

export async function fetchLeverBoard(
  target: DiscoveredAtsTarget
): Promise<DiscoveredJobCandidate[]> {
  const hostKey = `lever:${target.slug}`;
  if (isCircuitOpen(hostKey)) return [];
  try {
    let res = await safePublicFetch(
      `https://api.lever.co/v0/postings/${encodeURIComponent(target.slug)}?mode=json`,
      { timeoutMs: 3800 }
    );
    if (res.status === 404) {
      res = await safePublicFetch(
        `https://api.eu.lever.co/v0/postings/${encodeURIComponent(target.slug)}?mode=json`,
        { timeoutMs: 3800 }
      );
    }
    if (!res.ok) {
      recordHostResult(hostKey, res.status === 404);
      return [];
    }
    recordHostResult(hostKey, true);
    const postings = (await res.json()) as {
      id?: string;
      text?: string;
      hostedUrl?: string;
      applyUrl?: string;
      descriptionPlain?: string;
      description?: string;
      createdAt?: number;
      categories?: { location?: string; commitment?: string; team?: string };
      workplaceType?: string;
    }[];
    if (!Array.isArray(postings)) return [];

    const out: DiscoveredJobCandidate[] = [];
    for (const p of postings) {
      if (!p.text || !p.hostedUrl) continue;
      if (!/\b(software|developer|engineer|intern|backend|frontend|full[- ]?stack|python|java|react|node|devops|cloud|data|ai|ml)\b/i.test(p.text)) {
        continue;
      }
      const plain = p.descriptionPlain || stripHtml(p.description || "");
      const loc = p.categories?.location || p.workplaceType || "Global / Remote";
      const contacts = extractPublicContactsFromHtmlOrText({
        content: p.description || plain,
        sourceUrl: p.hostedUrl,
        companyDomain: target.companyDomain,
        method: "job_description",
      });
      out.push({
        role: p.text.trim(),
        company: target.companyName,
        companyDomain: target.companyDomain,
        location: loc,
        workMode: detectWorkMode(`${loc} ${p.workplaceType || ""} ${plain.slice(0, 300)}`),
        stipend: p.categories?.commitment || "As per company policy",
        opportunityType: detectOpportunityType(p.text, `${p.categories?.commitment || ""} ${plain}`),
        source: "Startup Career",
        sourceUrl: canonicalizeJobUrl(p.hostedUrl),
        applyUrl: p.applyUrl || p.hostedUrl,
        atsProvider: "lever",
        atsJobId: String(p.id || ""),
        techStack: extractTechStackFromText(`${p.text} ${plain.slice(0, 2000)}`),
        jdSummary: plain.slice(0, 500) || `${p.text} at ${target.companyName} (Lever).`,
        jdRawText: plain.slice(0, 4000),
        publishedAt: p.createdAt ? new Date(p.createdAt).toISOString() : "",
        sourceConfidence: 95,
        discoveredContacts: contacts,
      });
      if (out.length >= 25) break;
    }
    return out;
  } catch {
    recordHostResult(hostKey, false);
    return [];
  }
}

export async function fetchAshbyBoard(
  target: DiscoveredAtsTarget
): Promise<DiscoveredJobCandidate[]> {
  const hostKey = `ashby:${target.slug}`;
  if (isCircuitOpen(hostKey)) return [];
  try {
    const res = await safePublicFetch(
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(target.slug)}?includeCompensation=true`,
      { timeoutMs: 3800 }
    );
    if (!res.ok) {
      recordHostResult(hostKey, res.status === 404);
      return [];
    }
    recordHostResult(hostKey, true);
    const data = (await res.json()) as {
      jobs?: {
        id?: string;
        title?: string;
        location?: string;
        isListed?: boolean;
        isRemote?: boolean;
        workplaceType?: string;
        employmentType?: string;
        publishedAt?: string;
        descriptionPlain?: string;
        descriptionHtml?: string;
        jobUrl?: string;
        applyUrl?: string;
      }[];
    };
    const out: DiscoveredJobCandidate[] = [];
    for (const j of data.jobs || []) {
      if (j.isListed === false || !j.title || !j.jobUrl) continue;
      if (!/\b(software|developer|engineer|intern|backend|frontend|full[- ]?stack|python|java|react|node|devops|cloud|data|ai|ml)\b/i.test(j.title)) {
        continue;
      }
      const plain = j.descriptionPlain || stripHtml(j.descriptionHtml || "");
      const loc = j.location || (j.isRemote ? "Remote" : "Global");
      const contacts = extractPublicContactsFromHtmlOrText({
        content: j.descriptionHtml || plain,
        sourceUrl: j.jobUrl,
        companyDomain: target.companyDomain,
        method: "job_description",
      });
      out.push({
        role: j.title.trim(),
        company: target.companyName,
        companyDomain: target.companyDomain,
        location: loc,
        workMode: j.isRemote ? "remote" : detectWorkMode(`${loc} ${j.workplaceType || ""}`),
        stipend: j.employmentType || "As per company policy",
        opportunityType:
          j.employmentType === "Intern"
            ? "internship"
            : detectOpportunityType(j.title, `${j.employmentType || ""} ${plain}`),
        source: "Startup Career",
        sourceUrl: canonicalizeJobUrl(j.jobUrl),
        applyUrl: j.applyUrl || j.jobUrl,
        atsProvider: "ashby",
        atsJobId: String(j.id || ""),
        techStack: extractTechStackFromText(`${j.title} ${plain.slice(0, 2000)}`),
        jdSummary: plain.slice(0, 500) || `${j.title} at ${target.companyName} (Ashby).`,
        jdRawText: plain.slice(0, 4000),
        publishedAt: j.publishedAt || "",
        sourceConfidence: 95,
        discoveredContacts: contacts,
      });
      if (out.length >= 25) break;
    }
    return out;
  } catch {
    recordHostResult(hostKey, false);
    return [];
  }
}

export async function fetchJobsFromAtsTarget(
  target: DiscoveredAtsTarget
): Promise<DiscoveredJobCandidate[]> {
  if (target.provider === "greenhouse") return fetchGreenhouseBoard(target);
  if (target.provider === "lever") return fetchLeverBoard(target);
  if (target.provider === "ashby") return fetchAshbyBoard(target);
  return [];
}
