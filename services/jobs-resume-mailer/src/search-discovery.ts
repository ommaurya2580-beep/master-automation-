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

  return { jobs, errors };
}

export async function searchSerperAtsBoards(roleNames: string[]): Promise<DiscoveredAtsTarget[]> {
  const apiKey = process.env.SERPER_API_KEY || "";
  if (!apiKey || roleNames.length === 0) return [];
  const targets: DiscoveredAtsTarget[] = [];
  const seen = new Set<string>();

  const queryRole = roleNames[0] || "Software Engineer Intern";
  try {
    const res = await safePublicFetch("https://google.serper.dev/search", {
      method: "POST",
      timeoutMs: 4000,
      headers: {
        "content-type": "application/json",
        "X-API-KEY": apiKey,
      },
      body: JSON.stringify({
        q: `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com) "${queryRole}"`,
        num: 10,
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      organic?: { link?: string; title?: string }[];
    };
    for (const item of data.organic || []) {
      const link = item.link || "";
      const detected = detectAtsFromHtml(link, link);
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
  } catch {
    // Optional Search discovery degrades gracefully
  }
  return targets;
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
