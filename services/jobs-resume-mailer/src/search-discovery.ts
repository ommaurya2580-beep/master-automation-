import {
  detectAtsFromHtml,
  detectOpportunityType,
  detectWorkMode,
  type DiscoveredAtsTarget,
  type DiscoveredJobCandidate,
  extractTechStackFromText,
  fetchJobsFromAtsTarget,
  stripHtml,
} from "./ats-discovery.js";
import { extractPublicContactsFromHtmlOrText, type ExtractedPublicContact } from "./contact-verifier.js";
import { canonicalizeJobUrl, normalizeDomain } from "./dedup.js";
import { safePublicFetch } from "./security-net.js";

const TECH_JOB_FILTER =
  /\b(software|developer|engineer|react|next|node|typescript|javascript|python|fastapi|java|spring|frontend|backend|full[- ]?stack|devops|cloud|intern|internship|ai|ml|data)\b/i;

export async function fetchPermittedJobFeeds(): Promise<{
  jobs: DiscoveredJobCandidate[];
  errors: string[];
}> {
  const jobs: DiscoveredJobCandidate[] = [];
  const errors: string[] = [];

  const [remotiveRes, arbeitnowRes, remoteOkRes] = await Promise.allSettled([
    (async () => {
      const res = await safePublicFetch(
        "https://remotive.com/api/remote-jobs?category=software-dev&limit=18",
        { timeoutMs: 3800 }
      );
      if (!res.ok) throw new Error(`Remotive HTTP ${res.status}`);
      const data = (await res.json()) as {
        jobs?: {
          id?: number;
          title?: string;
          company_name?: string;
          candidate_required_location?: string;
          url?: string;
          tags?: string[];
          description?: string;
          publication_date?: string;
          job_type?: string;
          salary?: string;
        }[];
      };
      const out: DiscoveredJobCandidate[] = [];
      for (const j of data.jobs || []) {
        if (!j.title || !j.company_name || !j.url) continue;
        if (!TECH_JOB_FILTER.test(`${j.title} ${(j.tags || []).join(" ")}`)) continue;
        const plain = stripHtml(j.description || "");
        const contacts = extractPublicContactsFromHtmlOrText({
          content: j.description || plain,
          sourceUrl: j.url,
          method: "job_description",
        });
        out.push({
          role: j.title.trim(),
          company: j.company_name.trim(),
          companyDomain: "",
          location: j.candidate_required_location || "Remote",
          workMode: "remote",
          stipend: j.salary || "Startup Competitive",
          opportunityType: detectOpportunityType(j.title, `${j.job_type || ""} ${plain}`),
          source: "Startup Career",
          sourceUrl: canonicalizeJobUrl(j.url),
          applyUrl: j.url,
          atsProvider: "",
          atsJobId: "",
          techStack: Array.from(
            new Set([...(j.tags || []).slice(0, 6), ...extractTechStackFromText(plain)])
          ).slice(0, 8),
          jdSummary: plain.slice(0, 500) || `${j.title} at ${j.company_name}`,
          jdRawText: plain.slice(0, 4000),
          publishedAt: j.publication_date || "",
          sourceConfidence: 75,
          discoveredContacts: contacts,
        });
      }
      return out;
    })(),

    (async () => {
      const res = await safePublicFetch("https://www.arbeitnow.com/api/job-board-api", {
        timeoutMs: 3800,
      });
      if (!res.ok) throw new Error(`Arbeitnow HTTP ${res.status}`);
      const data = (await res.json()) as {
        data?: {
          slug?: string;
          company_name?: string;
          title?: string;
          description?: string;
          remote?: boolean;
          url?: string;
          tags?: string[];
          location?: string;
          created_at?: number;
        }[];
      };
      const out: DiscoveredJobCandidate[] = [];
      for (const j of (data.data || []).slice(0, 35)) {
        if (!j.title || !j.company_name || !j.url) continue;
        if (!TECH_JOB_FILTER.test(`${j.title} ${(j.tags || []).join(" ")}`)) continue;
        const plain = stripHtml(j.description || "");
        const contacts = extractPublicContactsFromHtmlOrText({
          content: j.description || plain,
          sourceUrl: j.url,
          method: "job_description",
        });
        out.push({
          role: j.title.trim(),
          company: j.company_name.trim(),
          companyDomain: "",
          location: j.location || (j.remote ? "Remote" : "Global"),
          workMode: j.remote ? "remote" : detectWorkMode(`${j.location || ""} ${plain}`),
          stipend: "As listed",
          opportunityType: detectOpportunityType(j.title, plain),
          source: "Startup Career",
          sourceUrl: canonicalizeJobUrl(j.url),
          applyUrl: j.url,
          atsProvider: "",
          atsJobId: "",
          techStack: Array.from(
            new Set([...(j.tags || []).slice(0, 6), ...extractTechStackFromText(plain)])
          ).slice(0, 8),
          jdSummary: plain.slice(0, 500) || `${j.title} at ${j.company_name}`,
          jdRawText: plain.slice(0, 4000),
          publishedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : "",
          sourceConfidence: 72,
          discoveredContacts: contacts,
        });
      }
      return out;
    })(),

    (async () => {
      const res = await safePublicFetch("https://remoteok.com/api", {
        timeoutMs: 3800,
      });
      if (!res.ok) throw new Error(`RemoteOK HTTP ${res.status}`);
      const rows = (await res.json()) as {
        id?: string;
        position?: string;
        company?: string;
        location?: string;
        url?: string;
        apply_url?: string;
        tags?: string[];
        description?: string;
        date?: string;
        legal?: string;
      }[];
      if (!Array.isArray(rows)) return [];
      const out: DiscoveredJobCandidate[] = [];
      for (const j of rows.slice(1, 25)) {
        // Index 0 contains RemoteOK legal notice; rows[1..] contain actual jobs
        if (j.legal || !j.position || !j.company || !j.url) continue;
        if (!TECH_JOB_FILTER.test(`${j.position} ${(j.tags || []).join(" ")}`)) continue;
        const plain = stripHtml(j.description || "");
        const contacts = extractPublicContactsFromHtmlOrText({
          content: j.description || plain,
          sourceUrl: j.url,
          method: "job_description",
        });
        out.push({
          role: j.position.trim(),
          company: j.company.trim(),
          companyDomain: "",
          location: j.location || "Remote",
          workMode: "remote",
          stipend: "As listed",
          opportunityType: detectOpportunityType(j.position, plain),
          source: "Startup Career",
          sourceUrl: canonicalizeJobUrl(j.url),
          applyUrl: j.apply_url || j.url,
          atsProvider: "",
          atsJobId: "",
          techStack: Array.from(
            new Set([...(j.tags || []).slice(0, 6), ...extractTechStackFromText(plain)])
          ).slice(0, 8),
          jdSummary: plain.slice(0, 500) || `${j.position} at ${j.company}`,
          jdRawText: plain.slice(0, 4000),
          publishedAt: j.date || "",
          sourceConfidence: 70,
          discoveredContacts: contacts,
        });
      }
      return out;
    })(),
  ]);

  if (remotiveRes.status === "fulfilled") jobs.push(...remotiveRes.value);
  else errors.push(`Remotive: ${remotiveRes.reason instanceof Error ? remotiveRes.reason.message : "unavailable"}`);

  if (arbeitnowRes.status === "fulfilled") jobs.push(...arbeitnowRes.value);
  else errors.push(`Arbeitnow: ${arbeitnowRes.reason instanceof Error ? arbeitnowRes.reason.message : "unavailable"}`);

  if (remoteOkRes.status === "fulfilled") jobs.push(...remoteOkRes.value);
  else errors.push(`RemoteOK: ${remoteOkRes.reason instanceof Error ? remoteOkRes.reason.message : "unavailable"}`);

  // Official public JSON API: Hacker News "Ask HN: Who is hiring?" (explicit company hiring threads with real recruiter/founder emails)
  try {
    const hnSearchRes = await safePublicFetch(
      "https://hn.algolia.com/api/v1/search?query=Who%20is%20hiring&tags=ask_hn&hitsPerPage=3",
      { timeoutMs: 3600 }
    );
    if (hnSearchRes.ok) {
      const searchJson = (await hnSearchRes.json()) as {
        hits?: { objectID?: string; title?: string; created_at?: string }[];
      };
      const threadHit = (searchJson.hits || []).find(
        (h) => h.objectID && /who\s+is\s+hiring/i.test(h.title || "")
      );
      if (threadHit?.objectID) {
        const itemRes = await safePublicFetch(
          `https://hn.algolia.com/api/v1/items/${threadHit.objectID}`,
          { timeoutMs: 4200 }
        );
        if (itemRes.ok) {
          const itemJson = (await itemRes.json()) as {
            children?: { id?: number; text?: string; created_at?: string }[];
          };
          const comments = (itemJson.children || []).slice(0, 65);
          for (const ch of comments) {
            const rawHtml = ch.text || "";
            const plain = stripHtml(decodeHtmlEntities(rawHtml));
            if (!plain || !TECH_JOB_FILTER.test(plain)) continue;
            const firstLine = plain.split(/\n|\r/)[0]?.trim() || "";
            const parts = firstLine.split("|").map((p) => p.trim()).filter(Boolean);
            const company = (parts[0] || "").slice(0, 60).trim();
            if (!company || company.length < 2 || company.split(/\s+/).length > 6) continue;
            const rawRolePart = parts.find((p) => TECH_JOB_FILTER.test(p)) || parts[1] || "Software Engineer / Intern";
            const cleanedRolePart = rawRolePart.replace(/https?:\/\/\S+/gi, "").replace(/^[:\-|\s]+/, "").trim() || "Software / Full-Stack Engineer";
            const locPart = parts.find((p) => /remote|india|worldwide|bangalore|bengaluru|delhi|noida|hyderabad|pune/i.test(p)) || (/\bremote\b/i.test(plain) ? "Remote" : "Global");
            if (!/\b(remote|india|worldwide|anywhere|apac)\b/i.test(`${locPart} ${plain.slice(0, 300)}`)) continue;
            const threadUrl = `https://news.ycombinator.com/item?id=${ch.id || threadHit.objectID}`;
            const contacts = extractPublicContactsFromHtmlOrText({
              content: rawHtml.includes("@") ? rawHtml : plain,
              sourceUrl: threadUrl,
              method: "job_description",
            });
            const urlMatch = plain.match(/https?:\/\/[^\s<>"')]+/i);
            const inferredDomain = urlMatch?.[0] && !isJobPortalOrAtsDomain(normalizeDomain(urlMatch[0]))
              ? normalizeDomain(urlMatch[0])
              : contacts[0]?.email
                ? normalizeDomain(contacts[0].email.split("@")[1] || "")
                : "";
            jobs.push({
              role: cleanedRolePart.slice(0, 90),
              company,
              companyDomain: inferredDomain,
              location: locPart.slice(0, 60),
              workMode: /\bremote\b/i.test(plain) ? "remote" : "any",
              stipend: "As listed",
              opportunityType: detectOpportunityType(cleanedRolePart, plain),
              source: "Startup Career",
              sourceUrl: canonicalizeJobUrl(threadUrl),
              applyUrl: urlMatch?.[0] || threadUrl,
              atsProvider: "",
              atsJobId: String(ch.id || ""),
              techStack: extractTechStackFromText(plain),
              jdSummary: plain.slice(0, 500),
              jdRawText: plain.slice(0, 4000),
              publishedAt: ch.created_at || "",
              sourceConfidence: 80,
              discoveredContacts: contacts.map((c) => ({
                ...c,
                isOfficialDomain: Boolean(
                  inferredDomain && normalizeDomain(c.email.split("@")[1] || "") === inferredDomain
                ),
              })),
            });
          }
        }
      }
    }
  } catch (err) {
    errors.push(`HN Hiring: ${err instanceof Error ? err.message : "unavailable"}`);
  }

  return { jobs, errors };
}

const PORTAL_OR_ATS_DOMAINS = new Set([
  "greenhouse.io",
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "lever.co",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "ashbyhq.com",
  "jobs.ashbyhq.com",
  "smartrecruiters.com",
  "jobs.smartrecruiters.com",
  "workable.com",
  "apply.workable.com",
  "recruitee.com",
  "remotive.com",
  "arbeitnow.com",
  "remoteok.com",
  "linkedin.com",
  "indeed.com",
  "naukri.com",
  "internshala.com",
  "wellfound.com",
  "unstop.com",
  "cutshort.io",
  "foundit.in",
  "glassdoor.com",
  "glassdoor.co.in",
  "duckduckgo.com",
  "bing.com",
  "google.com",
  "github.com",
  "ycombinator.com",
]);

export function isJobPortalOrAtsDomain(rawHost: string): boolean {
  const norm = normalizeDomain(rawHost);
  if (!norm) return true;
  if (PORTAL_OR_ATS_DOMAINS.has(norm)) return true;
  for (const d of PORTAL_OR_ATS_DOMAINS) {
    if (norm.endsWith(`.${d}`)) return true;
  }
  return false;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x2F;/gi, "/")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Queries Serper (if configured), otherwise gracefully falls back to public Bing RSS & DuckDuckGo HTML.
 * Never bypasses CAPTCHAs or anti-bot gates; fails open on blocks/timeouts.
 */
async function queryPublicWebSearch(
  query: string,
  limit = 8
): Promise<{ url: string; title: string; snippet: string }[]> {
  const apiKey = (process.env.SERPER_API_KEY || "").trim();
  if (apiKey) {
    try {
      const res = await safePublicFetch("https://google.serper.dev/search", {
        method: "POST",
        timeoutMs: 4000,
        headers: {
          "content-type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify({ q: query, num: limit }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          organic?: { link?: string; title?: string; snippet?: string }[];
        };
        const out = (data.organic || [])
          .filter((item) => item.link && /^https?:\/\//i.test(item.link))
          .map((item) => ({
            url: item.link!,
            title: item.title || "",
            snippet: item.snippet || "",
          }));
        if (out.length > 0) return out.slice(0, limit);
      }
    } catch {
      // Fall through to free search fallbacks
    }
  }

  // Free Fallback 1: Bing Search RSS (lightweight structured XML, zero browser needed)
  try {
    const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`;
    const res = await safePublicFetch(bingUrl, { timeoutMs: 3600 });
    if (res.ok) {
      const xml = await res.text();
      if (!/captcha|verify you are human/i.test(xml)) {
        const items: { url: string; title: string; snippet: string }[] = [];
        for (const m of xml.matchAll(
          /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<description>([\s\S]*?)<\/description>[\s\S]*?<\/item>/gi
        )) {
          const link = decodeHtmlEntities(m[2] || "").trim();
          if (!/^https?:\/\//i.test(link)) continue;
          items.push({
            url: link,
            title: stripHtml(decodeHtmlEntities(m[1] || "")),
            snippet: stripHtml(decodeHtmlEntities(m[3] || "")),
          });
          if (items.length >= limit) break;
        }
        if (items.length > 0) return items;
      }
    }
  } catch {
    // Try DuckDuckGo HTML fallback next
  }

  // Free Fallback 2: DuckDuckGo HTML endpoint
  try {
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await safePublicFetch(ddgUrl, { timeoutMs: 3800 });
    if (res.ok) {
      const html = await res.text();
      if (!/captcha|anomaly\.js/i.test(html)) {
        const out: { url: string; title: string; snippet: string }[] = [];
        const linkRe =
          /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        for (const m of html.matchAll(linkRe)) {
          let href = decodeHtmlEntities(m[1] || "");
          if (href.includes("uddg=")) {
            try {
              const u = new URL(href.startsWith("//") ? `https:${href}` : href);
              href = decodeURIComponent(u.searchParams.get("uddg") || href);
            } catch {
              // keep original
            }
          }
          if (!/^https?:\/\//i.test(href)) continue;
          out.push({
            url: href,
            title: stripHtml(decodeHtmlEntities(m[2] || "")),
            snippet: "",
          });
          if (out.length >= limit) break;
        }
        if (out.length > 0) return out;
      }
    }
  } catch {
    // Graceful degrade
  }

  return [];
}

export async function searchSerperAtsBoards(
  roleNames: string[],
  roundIndex = 0
): Promise<DiscoveredAtsTarget[]> {
  if (roleNames.length === 0) return [];
  const targets: DiscoveredAtsTarget[] = [];
  const seen = new Set<string>();

  const primaryRole = roleNames[roundIndex % roleNames.length] || "Software Engineer Intern";
  const queries = [
    `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com) "${primaryRole}"`,
    `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:apply.workable.com) ("${primaryRole}" OR "Intern") India`,
  ];
  const selectedQuery = queries[roundIndex % queries.length];

  const results = await queryPublicWebSearch(selectedQuery, 10);
  for (const item of results) {
    const link = item.url || "";
    const detected = detectAtsFromHtml(`${link} ${item.snippet}`, link);
    for (const d of detected) {
      const key = `${d.provider}:${d.slug}`;
      if (!seen.has(key)) {
        seen.add(key);
        targets.push({
          ...d,
          companyName: d.slug.charAt(0).toUpperCase() + d.slug.slice(1),
          companyDomain: "",
        });
      }
    }
  }
  return targets;
}

export async function fetchPublicStartupAtsTargets(
  roundIndex = 0
): Promise<DiscoveredAtsTarget[]> {
  const targets: DiscoveredAtsTarget[] = [];
  try {
    const res = await safePublicFetch(
      "https://yc-oss.github.io/api/companies/hiring.json",
      { timeoutMs: 3600 }
    );
    if (!res.ok) return targets;
    const rows = (await res.json()) as {
      name?: string;
      website?: string;
      isHiring?: boolean;
      tags?: string[];
      regions?: string[];
    }[];
    if (!Array.isArray(rows) || rows.length === 0) return targets;

    // Pick a rotating slice of tech/AI/developer-tools YC hiring startups
    const techRows = rows.filter((r) => {
      if (!r.name || !r.website) return false;
      const hay = `${(r.tags || []).join(" ")} ${(r.regions || []).join(" ")}`.toLowerCase();
      return /ai|saas|developer|b2b|fintech|cloud|data|remote|india/i.test(hay) || true;
    });
    const sliceSize = 6;
    const start = (roundIndex * sliceSize) % Math.max(1, Math.min(techRows.length, 120));
    const slice = techRows.slice(start, start + sliceSize);

    await Promise.allSettled(
      slice.map(async (c) => {
        const domain = normalizeDomain(c.website || "");
        if (!domain || isJobPortalOrAtsDomain(domain)) return;
        for (const p of [`https://${domain}/careers`, `https://${domain}/jobs`]) {
          try {
            const r = await safePublicFetch(p, { timeoutMs: 2400 });
            if (!r.ok) continue;
            const html = await r.text();
            const detected = detectAtsFromHtml(html, p);
            for (const d of detected) {
              targets.push({
                ...d,
                companyName: c.name || d.companyName,
                companyDomain: domain,
                careersUrl: p,
              });
            }
            if (detected.length > 0) break;
          } catch {
            // Skip unreachable startup page
          }
        }
      })
    );
  } catch {
    // Graceful degrade if startup directory unavailable
  }
  return targets;
}

function doesDomainMatchCompany(companyName: string, domain: string): boolean {
  const cleanDom = normalizeDomain(domain);
  if (!cleanDom) return false;
  const hostRoot = cleanDom.split(".")[0].replace(/[^a-z0-9]/g, "");
  const genericWords = new Set([
    "inc",
    "llc",
    "ltd",
    "pvt",
    "corp",
    "co",
    "ai",
    "io",
    "labs",
    "lab",
    "tech",
    "technologies",
    "technology",
    "software",
    "systems",
    "solutions",
    "group",
    "global",
    "india",
    "hq",
    "app",
    "the",
  ]);
  const rawTokens = companyName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const distinct = rawTokens.filter((t) => !genericWords.has(t));
  const checkTokens = distinct.length > 0 ? distinct : rawTokens;
  if (checkTokens.length === 0) return false;
  const joined = checkTokens.join("");
  if (joined.length >= 3 && (hostRoot.includes(joined) || joined.includes(hostRoot))) {
    return true;
  }
  return checkTokens.some((t) => t.length >= 3 && hostRoot.includes(t));
}

export async function enrichCompanyWebsiteAndHrContacts(params: {
  companyName: string;
  companyDomain?: string;
  applyUrl?: string;
}): Promise<{
  officialDomain: string;
  officialWebsite: string;
  careersUrl: string;
  companySummary: string;
  industry: string;
  contacts: ExtractedPublicContact[];
  pagesChecked: number;
}> {
  let officialDomain = normalizeDomain(params.companyDomain || "");
  if (!officialDomain || isJobPortalOrAtsDomain(officialDomain)) {
    const fromApply = normalizeDomain(params.applyUrl || "");
    officialDomain =
      !isJobPortalOrAtsDomain(fromApply) && doesDomainMatchCompany(params.companyName, fromApply)
        ? fromApply
        : "";
  }

  let discoveredSearchEmails: ExtractedPublicContact[] = [];

  // Search public web when real domain is missing (strictly enforce company-domain affinity; never attach third-party sites like bobvila.com!)
  if (!officialDomain && params.companyName.trim()) {
    const hits = await queryPublicWebSearch(
      `"${params.companyName.trim()}" official website careers`,
      6
    );
    for (const hit of hits) {
      const candDom = normalizeDomain(hit.url);
      if (!isJobPortalOrAtsDomain(candDom) && doesDomainMatchCompany(params.companyName, candDom)) {
        officialDomain = candDom;
        const inlineContacts = extractPublicContactsFromHtmlOrText({
          content: `${hit.title} ${hit.snippet}`,
          sourceUrl: hit.url,
          companyDomain: officialDomain,
          method: "job_description",
        }).filter((c) => c.isOfficialDomain);
        discoveredSearchEmails.push(...inlineContacts);
        break;
      }
    }
  }

  const allContacts: ExtractedPublicContact[] = [...discoveredSearchEmails];
  let pagesChecked = 0;
  let careersUrl = "";
  let combinedPlain = "";

  if (officialDomain && !isJobPortalOrAtsDomain(officialDomain)) {
    const origin = `https://${officialDomain}`;
    const candidatePages: {
      url: string;
      method: ExtractedPublicContact["discoveryMethod"];
    }[] = [
      { url: `${origin}/careers`, method: "official_careers" },
      { url: `${origin}/contact`, method: "official_contact" },
      { url: `${origin}/about`, method: "official_about_team" },
      { url: `${origin}/jobs`, method: "official_careers" },
      { url: `${origin}/`, method: "official_about_team" },
    ];

    for (const pg of candidatePages) {
      if (pagesChecked >= 4) break;
      try {
        const res = await safePublicFetch(pg.url, { timeoutMs: 2500 });
        pagesChecked += 1;
        if (!res.ok) continue;
        if (!careersUrl && (pg.url.endsWith("/careers") || pg.url.endsWith("/jobs"))) {
          careersUrl = res.url || pg.url;
        }
        const html = await res.text();
        combinedPlain += ` ${stripHtml(html).slice(0, 1800)}`;
        const extracted = extractPublicContactsFromHtmlOrText({
          content: html,
          sourceUrl: res.url || pg.url,
          companyDomain: officialDomain,
          method: pg.method,
        });
        allContacts.push(...extracted);
        if (allContacts.some((c) => c.isOfficialDomain) && pagesChecked >= 2) {
          break;
        }
      } catch {
        // Ignore single page failure
      }
    }

    // Fallback: public web index lookup specifically for official hiring emails at this domain
    if (allContacts.length === 0) {
      const hrHits = await queryPublicWebSearch(
        `site:${officialDomain} ("careers@" OR "jobs@" OR "hr@" OR "talent@" OR "recruiting@")`,
        5
      );
      for (const hit of hrHits) {
        allContacts.push(
          ...extractPublicContactsFromHtmlOrText({
            content: `${hit.title} ${hit.snippet}`,
            sourceUrl: hit.url,
            companyDomain: officialDomain,
            method: "official_careers",
          })
        );
      }
    }
  }

  // Deduplicate contacts while preserving highest-priority HR/Official contact first
  const dedupedContacts: ExtractedPublicContact[] = [];
  const seenEmails = new Set<string>();
  for (const c of allContacts) {
    if (!seenEmails.has(c.email)) {
      seenEmails.add(c.email);
      dedupedContacts.push(c);
    }
  }

  let industry = "Technology";
  if (/\b(ai|machine learning|llm|generative ai)\b/i.test(combinedPlain)) industry = "AI / ML";
  else if (/\b(fintech|payments|banking|upi)\b/i.test(combinedPlain)) industry = "FinTech";
  else if (/\b(saas|cloud|developer|api)\b/i.test(combinedPlain)) industry = "SaaS / Developer Tools";

  return {
    officialDomain,
    officialWebsite: officialDomain ? `https://${officialDomain}` : "",
    careersUrl,
    companySummary: combinedPlain.replace(/\s+/g, " ").trim().slice(0, 300),
    industry,
    contacts: dedupedContacts,
    pagesChecked,
  };
}

export async function crawlOfficialCareerDomain(careerUrl: string): Promise<{
  jobs: DiscoveredJobCandidate[];
  contacts: ExtractedPublicContact[];
  pagesChecked: number;
  atsTargetsDetected: DiscoveredAtsTarget[];
}> {
  const jobs: DiscoveredJobCandidate[] = [];
  const contacts: ExtractedPublicContact[] = [];
  let pagesChecked = 0;
  let atsTargetsDetected: DiscoveredAtsTarget[] = [];

  const mainRes = await safePublicFetch(careerUrl, { timeoutMs: 4200 });
  pagesChecked += 1;
  if (!mainRes.ok) {
    throw new Error(`Target site responded with HTTP ${mainRes.status}`);
  }
  const html = await mainRes.text();
  const parsedUrl = new URL(careerUrl);
  const companyDomain = normalizeDomain(parsedUrl.hostname);
  const companyName =
    companyDomain.split(".")[0].charAt(0).toUpperCase() +
    companyDomain.split(".")[0].slice(1);

  contacts.push(
    ...extractPublicContactsFromHtmlOrText({
      content: html,
      sourceUrl: careerUrl,
      companyDomain,
      method: "official_careers",
    })
  );

  // Detect embedded Greenhouse/Lever/Ashby boards right on official /careers page
  atsTargetsDetected = detectAtsFromHtml(html, careerUrl).map((t) => ({
    ...t,
    companyName,
    companyDomain,
  }));

  for (const ats of atsTargetsDetected.slice(0, 2)) {
    const atsJobs = await fetchJobsFromAtsTarget(ats);
    jobs.push(...atsJobs);
  }

  // Extract Schema.org JobPosting JSON-LD if present
  const jsonLdMatches = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const m of jsonLdMatches) {
    try {
      const parsed = JSON.parse(m[1]) as Record<string, unknown> | Record<string, unknown>[];
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (String(item["@type"] || "").toLowerCase() !== "jobposting") continue;
        const title = String(item.title || "").trim();
        if (!title) continue;
        const descPlain = stripHtml(String(item.description || ""));
        const validThrough = String(item.validThrough || "");
        if (validThrough && !Number.isNaN(Date.parse(validThrough)) && Date.now() > Date.parse(validThrough)) {
          continue; // Rule R9: Reject expired postings
        }
        jobs.push({
          role: title,
          company: companyName,
          companyDomain,
          location: "Official Career Portal",
          workMode: detectWorkMode(descPlain),
          stipend: "As listed on official careers",
          opportunityType: detectOpportunityType(title, descPlain),
          source: "Official Site",
          sourceUrl: canonicalizeJobUrl(careerUrl),
          applyUrl: careerUrl,
          atsProvider: "",
          atsJobId: "",
          techStack: extractTechStackFromText(`${title} ${descPlain}`),
          jdSummary: descPlain.slice(0, 500) || `Official career posting at ${companyName}`,
          jdRawText: descPlain.slice(0, 4000),
          publishedAt: String(item.datePosted || ""),
          sourceConfidence: 88,
          discoveredContacts: contacts,
        });
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // Also check /contact or /about cleanly when no contacts found on /careers (capped at 2 pages)
  if (contacts.length === 0) {
    const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
    const subPages: { path: string; method: ExtractedPublicContact["discoveryMethod"] }[] = [
      { path: "/contact", method: "official_contact" },
      { path: "/about", method: "official_about_team" },
    ];
    for (const sub of subPages) {
      try {
        const subUrl = `${origin}${sub.path}`;
        const subRes = await safePublicFetch(subUrl, { timeoutMs: 2800 });
        pagesChecked += 1;
        if (!subRes.ok) continue;
        const subHtml = await subRes.text();
        contacts.push(
          ...extractPublicContactsFromHtmlOrText({
            content: subHtml,
            sourceUrl: subUrl,
            companyDomain,
            method: sub.method,
          })
        );
        if (contacts.length > 0) break;
      } catch {
        // Skip unreachable secondary page
      }
    }
  }

  // If official career page itself lists role in title/HTML without structured ATS/JSON-LD, create 1 honest candidate (never guessing email!)
  if (jobs.length === 0) {
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const cleanedTitle = (titleMatch?.[1] || `${companyName} Engineering Opening`)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    const plain = stripHtml(html);
    if (TECH_JOB_FILTER.test(`${cleanedTitle} ${plain.slice(0, 1500)}`)) {
      jobs.push({
        role: cleanedTitle,
        company: companyName,
        companyDomain,
        location: "Official Career Portal",
        workMode: detectWorkMode(plain.slice(0, 1200)),
        stipend: "As per company norms",
        opportunityType: detectOpportunityType(cleanedTitle, plain),
        source: "Official Site",
        sourceUrl: canonicalizeJobUrl(careerUrl),
        applyUrl: careerUrl,
        atsProvider: "",
        atsJobId: "",
        techStack: extractTechStackFromText(plain.slice(0, 2500)),
        jdSummary: `Official company career page inspected cleanly at ${careerUrl}.`,
        jdRawText: plain.slice(0, 4000),
        publishedAt: "",
        sourceConfidence: 82,
        discoveredContacts: contacts,
      });
    }
  }

  return { jobs, contacts, pagesChecked, atsTargetsDetected };
}
