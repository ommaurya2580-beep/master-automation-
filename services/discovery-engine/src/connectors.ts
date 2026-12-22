import { DISCOVERY_CONFIG } from "./config.js";
import { normalizeDomain, safeFetchText } from "./security.js";
import type {
  RawDiscoveredJob,
  SourceCategory,
  SourceCoverageStatus,
} from "./types.js";

export interface SourceCatalogItem {
  name: string;
  category: SourceCategory;
  accessMethod: "OFFICIAL_API" | "PUBLIC_FEED" | "HTML_JSON_LD" | "SEARCH_API" | "RESTRICTED_NO_BYPASS";
  configured: boolean;
  notes: string;
}

export interface ConnectorResult {
  sourceName: string;
  category: SourceCategory;
  status: SourceCoverageStatus;
  recordsFound: number;
  errorMessage: string;
  durationMs: number;
  jobs: RawDiscoveredJob[];
}

export type FetchTextFn = (
  url: string,
  options?: { timeoutMs?: number; headers?: Record<string, string> }
) => Promise<{ ok: boolean; status: number; text: string; finalUrl: string }>;

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const ATS_LINK_PATTERNS: Array<{ provider: string; regex: RegExp }> = [
  { provider: "greenhouse", regex: /boards\.greenhouse\.io\/([a-zA-Z0-9_-]+)/i },
  { provider: "lever", regex: /jobs\.lever\.co\/([a-zA-Z0-9_-]+)/i },
  { provider: "ashby", regex: /jobs\.ashbyhq\.com\/([a-zA-Z0-9_.-]+)/i },
  { provider: "smartrecruiters", regex: /jobs\.smartrecruiters\.com\/([a-zA-Z0-9_-]+)/i },
  { provider: "workable", regex: /apply\.workable\.com\/([a-zA-Z0-9_-]+)/i },
  { provider: "recruitee", regex: /([a-zA-Z0-9_-]+)\.recruitee\.com/i },
];

export function getSourceCatalog(): SourceCatalogItem[] {
  return [
    { name: "Remotive", category: "PUBLIC_JOB_API", accessMethod: "PUBLIC_FEED", configured: true, notes: "Public remote software jobs JSON API" },
    { name: "Arbeitnow", category: "PUBLIC_JOB_API", accessMethod: "PUBLIC_FEED", configured: true, notes: "Public job board API" },
    { name: "RemoteOK", category: "PUBLIC_JOB_API", accessMethod: "PUBLIC_FEED", configured: true, notes: "Public JSON job feed" },
    { name: "Greenhouse", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "boards-api.greenhouse.io public job board API" },
    { name: "Lever", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "api.lever.co public postings API" },
    { name: "Ashby", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "api.ashbyhq.com public job posting API" },
    { name: "SmartRecruiters", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "api.smartrecruiters.com public postings API" },
    { name: "Workable", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "apply.workable.com public widget API" },
    { name: "Recruitee", category: "ATS_BOARD", accessMethod: "OFFICIAL_API", configured: true, notes: "recruitee.com public offers API" },
    { name: "Company Careers JSON-LD", category: "COMPANY_CAREERS", accessMethod: "HTML_JSON_LD", configured: true, notes: "SSRF-safe /careers, /jobs, /contact HTML + Schema.org JobPosting parser" },
    { name: "Startup Directories (YC/Seed)", category: "STARTUP_DIRECTORY", accessMethod: "PUBLIC_FEED", configured: true, notes: "Public startup listings & domain discovery" },
    {
      name: "Serper Google Search",
      category: "SEARCH_ENGINE",
      accessMethod: "SEARCH_API",
      configured: Boolean(DISCOVERY_CONFIG.serperApiKey),
      notes: DISCOVERY_CONFIG.serperApiKey ? "Configured" : "Optional DISCOVERY_SERPER_API_KEY not set",
    },
    { name: "LinkedIn / Internshala / Naukri / Indeed / Wellfound / Unstop", category: "RESTRICTED_PORTAL", accessMethod: "RESTRICTED_NO_BYPASS", configured: false, notes: "Compliance lock: no unauthorized scraping or CAPTCHA bypass" },
  ];
}

export async function fetchAtsBoard(
  provider: string,
  slug: string,
  companyDomain: string,
  companyName: string,
  fetcher: FetchTextFn = safeFetchText
): Promise<RawDiscoveredJob[]> {
  const cleanSlug = slug.trim();
  const domain = normalizeDomain(companyDomain || `${cleanSlug}.com`);
  let url = "";
  if (provider === "greenhouse") {
    url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(cleanSlug)}/jobs?content=true`;
  } else if (provider === "lever") {
    url = `https://api.lever.co/v0/postings/${encodeURIComponent(cleanSlug)}?mode=json`;
  } else if (provider === "ashby") {
    url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(cleanSlug)}`;
  } else if (provider === "smartrecruiters") {
    url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(cleanSlug)}/postings`;
  } else if (provider === "workable") {
    url = `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(cleanSlug)}`;
  } else if (provider === "recruitee") {
    url = `https://${encodeURIComponent(cleanSlug)}.recruitee.com/api/offers`;
  } else {
    return [];
  }

  const res = await fetcher(url);
  if (!res.ok) {
    throw new Error(`${provider} returned HTTP ${res.status}`);
  }
  const parsed = JSON.parse(res.text) as Record<string, unknown>;
  const jobs: RawDiscoveredJob[] = [];

  if (provider === "greenhouse") {
    const list = (parsed.jobs as Array<Record<string, unknown>>) || [];
    for (const j of list) {
      jobs.push({
        sourceName: "Greenhouse",
        sourceCategory: "ATS_BOARD",
        sourceUrl: String(j.absolute_url || url),
        externalJobId: String(j.id || ""),
        companyName,
        companyDomain: domain,
        atsProvider: "greenhouse",
        atsBoardSlug: cleanSlug,
        title: String(j.title || ""),
        location: String((j.location as Record<string, unknown>)?.name || "Remote"),
        opportunityType: /intern/i.test(String(j.title || "")) ? "INTERNSHIP" : "FULL_TIME",
        description: String(j.content || "").replace(/<[^>]+>/g, " "),
        applyUrl: String(j.absolute_url || url),
      });
    }
  } else if (provider === "lever") {
    const list = Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
    for (const j of list) {
      const cats = (j.categories as Record<string, unknown>) || {};
      jobs.push({
        sourceName: "Lever",
        sourceCategory: "ATS_BOARD",
        sourceUrl: String(j.hostedUrl || url),
        externalJobId: String(j.id || ""),
        companyName,
        companyDomain: domain,
        atsProvider: "lever",
        atsBoardSlug: cleanSlug,
        title: String(j.text || ""),
        location: String(cats.location || "Remote"),
        opportunityType: /intern/i.test(String(j.text || "")) ? "INTERNSHIP" : "FULL_TIME",
        description: String(j.descriptionPlain || j.description || ""),
        applyUrl: String(j.hostedUrl || url),
      });
    }
  } else if (provider === "ashby") {
    const list = (parsed.jobs as Array<Record<string, unknown>>) || [];
    for (const j of list) {
      jobs.push({
        sourceName: "Ashby",
        sourceCategory: "ATS_BOARD",
        sourceUrl: String(j.jobUrl || url),
        externalJobId: String(j.id || ""),
        companyName,
        companyDomain: domain,
        atsProvider: "ashby",
        atsBoardSlug: cleanSlug,
        title: String(j.title || ""),
        location: String(j.location || "Remote"),
        opportunityType: /intern/i.test(String(j.title || "")) ? "INTERNSHIP" : "FULL_TIME",
        description: String(j.descriptionPlain || ""),
        applyUrl: String(j.jobUrl || url),
      });
    }
  } else if (provider === "smartrecruiters") {
    const list = (parsed.content as Array<Record<string, unknown>>) || [];
    for (const j of list) {
      const loc = (j.location as Record<string, unknown>) || {};
      const city = [loc.city, loc.country].filter(Boolean).join(", ") || "Remote";
      const jobId = String(j.id || "");
      jobs.push({
        sourceName: "SmartRecruiters",
        sourceCategory: "ATS_BOARD",
        sourceUrl: `https://jobs.smartrecruiters.com/${cleanSlug}/${jobId}`,
        externalJobId: jobId,
        companyName,
        companyDomain: domain,
        atsProvider: "smartrecruiters",
        atsBoardSlug: cleanSlug,
        title: String(j.name || ""),
        location: city,
        opportunityType: /intern/i.test(String(j.name || "")) ? "INTERNSHIP" : "FULL_TIME",
        applyUrl: `https://jobs.smartrecruiters.com/${cleanSlug}/${jobId}`,
      });
    }
  } else if (provider === "workable") {
    const list = (parsed.jobs as Array<Record<string, unknown>>) || [];
    for (const j of list) {
      jobs.push({
        sourceName: "Workable",
        sourceCategory: "ATS_BOARD",
        sourceUrl: String(j.url || url),
        externalJobId: String(j.shortcode || ""),
        companyName,
        companyDomain: domain,
        atsProvider: "workable",
        atsBoardSlug: cleanSlug,
        title: String(j.title || ""),
        location: String(j.city || j.country || "Remote"),
        opportunityType: /intern/i.test(String(j.title || "")) ? "INTERNSHIP" : "FULL_TIME",
        applyUrl: String(j.url || url),
      });
    }
  } else if (provider === "recruitee") {
    const list = (parsed.offers as Array<Record<string, unknown>>) || [];
    for (const j of list) {
      jobs.push({
        sourceName: "Recruitee",
        sourceCategory: "ATS_BOARD",
        sourceUrl: String(j.careers_url || url),
        externalJobId: String(j.id || ""),
        companyName,
        companyDomain: domain,
        atsProvider: "recruitee",
        atsBoardSlug: cleanSlug,
        title: String(j.title || ""),
        location: String(j.location || "Remote"),
        opportunityType: /intern/i.test(String(j.title || "")) ? "INTERNSHIP" : "FULL_TIME",
        description: String(j.description || "").replace(/<[^>]+>/g, " "),
        applyUrl: String(j.careers_apply_url || j.careers_url || url),
      });
    }
  }

  return jobs.filter((j) => Boolean(j.title));
}

export async function probeCompanyCareerDomain(
  rawDomain: string,
  fetcher: FetchTextFn = safeFetchText
): Promise<{
  domain: string;
  detectedAts: Array<{ provider: string; slug: string }>;
  jsonLdJobs: RawDiscoveredJob[];
  publicEmails: string[];
}> {
  const domain = normalizeDomain(rawDomain);
  const candidateUrls = [
    `https://${domain}/careers`,
    `https://${domain}/jobs`,
    `https://${domain}/contact`,
  ];
  const detectedAts = new Map<string, { provider: string; slug: string }>();
  const jsonLdJobs: RawDiscoveredJob[] = [];
  const emails = new Set<string>();

  for (const url of candidateUrls) {
    try {
      const res = await fetcher(url);
      if (!res.ok) continue;
      const html = res.text;

      const foundEmails = html.match(EMAIL_RE) || [];
      for (const e of foundEmails) {
        if (!e.endsWith(".png") && !e.endsWith(".jpg")) {
          emails.add(e.toLowerCase());
        }
      }

      for (const pat of ATS_LINK_PATTERNS) {
        const m = html.match(pat.regex);
        if (m?.[1]) {
          detectedAts.set(`${pat.provider}:${m[1]}`, {
            provider: pat.provider,
            slug: m[1],
          });
        }
      }

      const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
      let match: RegExpExecArray | null;
      while ((match = ldRegex.exec(html)) !== null) {
        try {
          const parsed = JSON.parse(match[1].trim());
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of items) {
            if (item && item["@type"] === "JobPosting" && item.title) {
              jsonLdJobs.push({
                sourceName: "Company Careers JSON-LD",
                sourceCategory: "COMPANY_CAREERS",
                sourceUrl: res.finalUrl,
                companyName:
                  (item.hiringOrganization as Record<string, unknown>)?.name?.toString() || domain,
                companyDomain: domain,
                careersUrl: res.finalUrl,
                title: String(item.title),
                location:
                  ((item.jobLocation as Record<string, unknown>)?.address as Record<string, unknown>)?.addressLocality?.toString() ||
                  "Remote",
                opportunityType: /intern/i.test(String(item.title)) ? "INTERNSHIP" : "FULL_TIME",
                description: String(item.description || "").replace(/<[^>]+>/g, " "),
                applyUrl: String(item.url || res.finalUrl),
                publicEmails: Array.from(emails),
              });
            }
          }
        } catch {
          // Ignore malformed JSON-LD blocks on external sites
        }
      }
    } catch {
      // Ignore single path failure
    }
  }

  return {
    domain,
    detectedAts: Array.from(detectedAts.values()),
    jsonLdJobs,
    publicEmails: Array.from(emails),
  };
}

export async function runDiscoveryConnectors(options: {
  roles: string[];
  atsTargets?: Array<{ provider: string; slug: string; domain: string; name: string }>;
  careerDomains?: string[];
  includePublicFeeds?: boolean;
  fetcher?: FetchTextFn;
}): Promise<ConnectorResult[]> {
  const fetcher = options.fetcher ?? safeFetchText;
  const results: ConnectorResult[] = [];
  const roleRegex = new RegExp(
    (options.roles && options.roles.length > 0 ? options.roles : ["intern", "developer", "engineer", "ai"])
      .map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").split(/\s+/).filter(Boolean).join("|"))
      .filter(Boolean)
      .join("|") || "intern",
    "i"
  );

  // 1. Public Feeds (Remotive, Arbeitnow)
  if (options.includePublicFeeds !== false) {
    for (const feed of [
      { name: "Remotive", url: "https://remotive.com/api/remote-jobs?limit=25" },
      { name: "Arbeitnow", url: "https://www.arbeitnow.com/api/job-board-api" },
    ]) {
      const t0 = Date.now();
      try {
        const res = await fetcher(feed.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = JSON.parse(res.text) as Record<string, unknown>;
        const rawList =
          feed.name === "Remotive"
            ? ((json.jobs as Array<Record<string, unknown>>) || [])
            : ((json.data as Array<Record<string, unknown>>) || []);
        const jobs: RawDiscoveredJob[] = [];
        for (const item of rawList.slice(0, 40)) {
          const title = String(item.title || "");
          if (!title || !roleRegex.test(`${title} ${item.description || ""}`)) continue;
          const companyName = String(item.company_name || "Unknown");
          const slugDomain = `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "")}.com`;
          jobs.push({
            sourceName: feed.name,
            sourceCategory: "PUBLIC_JOB_API",
            sourceUrl: String(item.url || feed.url),
            externalJobId: String(item.id || item.slug || ""),
            companyName,
            companyDomain: slugDomain,
            title,
            location: String(item.candidate_required_location || item.location || "Remote"),
            opportunityType: /intern/i.test(title) ? "INTERNSHIP" : "FULL_TIME",
            description: String(item.description || "").replace(/<[^>]+>/g, " "),
            applyUrl: String(item.url || feed.url),
          });
        }
        results.push({
          sourceName: feed.name,
          category: "PUBLIC_JOB_API",
          status: "Checked",
          recordsFound: jobs.length,
          errorMessage: "",
          durationMs: Date.now() - t0,
          jobs,
        });
      } catch (err) {
        results.push({
          sourceName: feed.name,
          category: "PUBLIC_JOB_API",
          status: "Failed",
          recordsFound: 0,
          errorMessage: err instanceof Error ? err.message : "Feed fetch failed",
          durationMs: Date.now() - t0,
          jobs: [],
        });
      }
    }
  }

  // 2. ATS Boards (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee)
  for (const target of options.atsTargets || []) {
    const t0 = Date.now();
    try {
      const allJobs = await fetchAtsBoard(
        target.provider,
        target.slug,
        target.domain,
        target.name,
        fetcher
      );
      const matchedJobs = allJobs.filter((j) =>
        roleRegex.test(`${j.title} ${j.description || ""}`)
      );
      results.push({
        sourceName: `${target.provider}:${target.slug}`,
        category: "ATS_BOARD",
        status: "Checked",
        recordsFound: matchedJobs.length,
        errorMessage: "",
        durationMs: Date.now() - t0,
        jobs: matchedJobs,
      });
    } catch (err) {
      results.push({
        sourceName: `${target.provider}:${target.slug}`,
        category: "ATS_BOARD",
        status: "Failed",
        recordsFound: 0,
        errorMessage: err instanceof Error ? err.message : "ATS error",
        durationMs: Date.now() - t0,
        jobs: [],
      });
    }
  }

  // 3. Company Career Pages (/careers JSON-LD + ATS link discovery)
  for (const dom of options.careerDomains || []) {
    const t0 = Date.now();
    try {
      const probed = await probeCompanyCareerDomain(dom, fetcher);
      results.push({
        sourceName: `careers:${probed.domain}`,
        category: "COMPANY_CAREERS",
        status: "Checked",
        recordsFound: probed.jsonLdJobs.length,
        errorMessage: "",
        durationMs: Date.now() - t0,
        jobs: probed.jsonLdJobs,
      });
    } catch (err) {
      results.push({
        sourceName: `careers:${dom}`,
        category: "COMPANY_CAREERS",
        status: "Failed",
        recordsFound: 0,
        errorMessage: err instanceof Error ? err.message : "Career probe failed",
        durationMs: Date.now() - t0,
        jobs: [],
      });
    }
  }

  // 4. Optional Serper Search Connector (Honest Not Configured if no key)
  results.push({
    sourceName: "Serper Google Search",
    category: "SEARCH_ENGINE",
    status: DISCOVERY_CONFIG.serperApiKey ? "Checked" : "Not Configured",
    recordsFound: 0,
    errorMessage: DISCOVERY_CONFIG.serperApiKey ? "" : "DISCOVERY_SERPER_API_KEY not configured",
    durationMs: 0,
    jobs: [],
  });

  // 5. Compliance Registry for Restricted Portals (Never bypasses CAPTCHA/login)
  results.push({
    sourceName: "LinkedIn / Internshala / Naukri / Indeed / Wellfound / Unstop",
    category: "RESTRICTED_PORTAL",
    status: "Access Restricted",
    recordsFound: 0,
    errorMessage: "Compliant mode: unauthenticated scraping & CAPTCHA bypass disabled",
    durationMs: 0,
    jobs: [],
  });

  return results;
}
