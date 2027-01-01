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
  /\b(software|developer|engineer|sde|swe|react|next|node|typescript|javascript|python|fastapi|java|spring|frontend|backend|full[- ]?stack|web\s+dev|devops|cloud|machine learning|generative ai|genai|llm|nlp|computer vision|deep learning|data\s+(?:science|scientist|engineer|analyst)|ai\s+(?:engineer|developer|intern)|ml\s+(?:engineer|intern))\b/i;

export interface SourceFetchMetric {
  found: number;
  status: "checked" | "failed" | "skipped_throttled";
  error?: string;
}

export interface FetchPermittedFeedsOptions {
  cursors?: Record<string, number>;
  throttledSources?: string[];
  roundIndex?: number;
}

const ROLE_QUERY_PACKS: { match: RegExp; queries: string[] }[] = [
  {
    match: /\b(ml|machine learning|ai|genai|llm|nlp|data|vision)\b/i,
    queries: [
      `"machine learning intern" OR "AI engineer intern" (India OR Remote) (Python OR PyTorch)`,
      `"GenAI intern" OR "NLP intern" OR "LLM intern" (India OR Remote) careers`,
    ],
  },
  {
    match: /\b(full[- ]?stack|mern)\b/i,
    queries: [
      `"full stack intern" OR "MERN intern" OR "React Node.js intern" (India OR Bengaluru OR Noida OR Remote)`,
      `"full stack developer intern" (startup OR careers) India`,
    ],
  },
  {
    match: /\b(backend|node|java|spring|python|api|server)\b/i,
    queries: [
      `"backend intern" OR "API developer intern" OR "Node.js intern" (India OR Noida OR Bengaluru OR Remote)`,
      `"Java Spring Boot intern" OR "Python backend intern" (India OR Remote) hiring`,
    ],
  },
  {
    match: /\b(frontend|react|next|ui)\b/i,
    queries: [
      `"frontend intern" OR "React intern" OR "Next.js intern" (India OR Remote OR Delhi NCR)`,
    ],
  },
];

function isIndiaFriendlyPortalQuery(locationText: string, bodyText: string): boolean {
  const hay = `${locationText} ${bodyText}`.toLowerCase();
  if (/\b(india|bengaluru|bangalore|noida|gurgaon|gurugram|delhi|hyderabad|pune|mumbai|chennai|kolkata|remote india|pan india)\b/i.test(hay)) {
    return true;
  }
  if (/\b(worldwide|anywhere|apac|asia|global remote)\b/i.test(hay)) return true;
  return !locationText.trim() || /\bremote\b/i.test(locationText);
}

export async function fetchPermittedJobFeeds(
  options: FetchPermittedFeedsOptions = {}
): Promise<{
  jobs: DiscoveredJobCandidate[];
  errors: string[];
  nextCursors: Record<string, number>;
  sourceMetrics: Record<string, SourceFetchMetric>;
}> {
  const jobs: DiscoveredJobCandidate[] = [];
  const errors: string[] = [];
  const cursors = options.cursors || {};
  const nextCursors: Record<string, number> = { ...cursors };
  const throttled = new Set(options.throttledSources || []);
  const roundIndex = options.roundIndex || 0;
  const sourceMetrics: Record<string, SourceFetchMetric> = {};

  const shouldRun = (key: string): boolean => {
    if (!throttled.has(key)) return true;
    // Throttled sources (0 matches across >=3 runs) only run every 4th round
    return roundIndex % 4 === 0;
  };

  const remotiveRun = shouldRun("remotive");
  const arbeitnowRun = shouldRun("arbeitnow");
  const remoteOkRun = shouldRun("remoteok");
  const jobicyRun = shouldRun("jobicy");
  const himalayasRun = shouldRun("himalayas");
  const unstopRun = shouldRun("unstop");

  const [remotiveRes, arbeitnowRes, remoteOkRes, jobicyRes, himalayasRes, unstopRes] =
    await Promise.allSettled([
      remotiveRun
        ? (async () => {
            const res = await safePublicFetch(
              "https://remotive.com/api/remote-jobs?category=software-dev&limit=25",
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
            const allRows = data.jobs || [];
            const cursor = (cursors.remotive || 0) % Math.max(1, allRows.length);
            const windowRows = [
              ...allRows.slice(0, 8),
              ...allRows.slice(cursor, cursor + 14),
            ];
            nextCursors.remotive =
              allRows.length > 0 ? (cursor + 12) % allRows.length : 0;

            const out: DiscoveredJobCandidate[] = [];
            const seenUrl = new Set<string>();
            for (const j of windowRows) {
              if (!j.title || !j.company_name || !j.url || seenUrl.has(j.url)) continue;
              seenUrl.add(j.url);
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
                feedSourceKey: "remotive",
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
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),

      arbeitnowRun
        ? (async () => {
            const page = ((cursors.arbeitnow_page || 0) % 4) + 1;
            const res = await safePublicFetch(
              `https://www.arbeitnow.com/api/job-board-api?page=${page}`,
              { timeoutMs: 3800 }
            );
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
            const rows = data.data || [];
            nextCursors.arbeitnow_page = rows.length >= 20 ? (page % 4) : 0;
            const out: DiscoveredJobCandidate[] = [];
            for (const j of rows.slice(0, 40)) {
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
                feedSourceKey: "arbeitnow",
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
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),

      remoteOkRun
        ? (async () => {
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
            const actualRows = rows.slice(1);
            const cursor = (cursors.remoteok || 0) % Math.max(1, Math.min(actualRows.length, 90));
            const picked = [
              ...actualRows.slice(0, 10),
              ...actualRows.slice(cursor, cursor + 18),
            ];
            nextCursors.remoteok = actualRows.length > 10 ? (cursor + 15) % Math.min(actualRows.length, 90) : 0;

            const out: DiscoveredJobCandidate[] = [];
            const seenUrl = new Set<string>();
            for (const j of picked) {
              if (j.legal || !j.position || !j.company || !j.url || seenUrl.has(j.url)) continue;
              seenUrl.add(j.url);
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
                feedSourceKey: "remoteok",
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
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),

      jobicyRun
        ? (async () => {
            const res = await safePublicFetch(
              "https://jobicy.com/api/v2/remote-jobs?count=30&tag=dev",
              { timeoutMs: 3600 }
            );
            if (!res.ok) throw new Error(`Jobicy HTTP ${res.status}`);
            const data = (await res.json()) as {
              jobs?: {
                url?: string;
                jobTitle?: string;
                companyName?: string;
                jobGeo?: string;
                jobType?: string[];
                jobExcerpt?: string;
                jobDescription?: string;
                pubDate?: string;
              }[];
            };
            const out: DiscoveredJobCandidate[] = [];
            for (const j of data.jobs || []) {
              if (!j.jobTitle || !j.companyName || !j.url) continue;
              if (!TECH_JOB_FILTER.test(`${j.jobTitle} ${j.jobExcerpt || ""}`)) continue;
              const plain = stripHtml(j.jobDescription || j.jobExcerpt || "");
              const contacts = extractPublicContactsFromHtmlOrText({
                content: j.jobDescription || plain,
                sourceUrl: j.url,
                method: "job_description",
              });
              out.push({
                role: j.jobTitle.trim(),
                company: j.companyName.trim(),
                companyDomain: "",
                location: j.jobGeo || "Remote",
                workMode: "remote",
                stipend: "As listed",
                opportunityType: detectOpportunityType(j.jobTitle, plain),
                source: "Startup Career",
                feedSourceKey: "jobicy",
                sourceUrl: canonicalizeJobUrl(j.url),
                applyUrl: j.url,
                atsProvider: "",
                atsJobId: "",
                techStack: extractTechStackFromText(`${j.jobTitle} ${plain}`),
                jdSummary: (j.jobExcerpt || plain).slice(0, 500),
                jdRawText: plain.slice(0, 4000),
                publishedAt: j.pubDate || "",
                sourceConfidence: 74,
                discoveredContacts: contacts,
              });
            }
            return out;
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),

      himalayasRun
        ? (async () => {
            const offset = ((cursors.himalayas || 0) % 100);
            const res = await safePublicFetch(
              `https://himalayas.app/jobs/api?limit=25&offset=${offset}`,
              { timeoutMs: 3600 }
            );
            if (!res.ok) throw new Error(`Himalayas HTTP ${res.status}`);
            const data = (await res.json()) as {
              jobs?: {
                title?: string;
                companyName?: string;
                applicationLink?: string;
                guid?: string;
                description?: string;
                excerpt?: string;
                locationRestrictions?: string[];
                categories?: string[];
                pubDate?: number;
                expiryDate?: number;
              }[];
            };
            const list = data.jobs || [];
            nextCursors.himalayas = list.length >= 20 ? (offset + 25) % 100 : 0;
            const out: DiscoveredJobCandidate[] = [];
            for (const j of list) {
              const link = j.applicationLink || j.guid || "";
              if (!j.title || !j.companyName || !link) continue;
              if (!TECH_JOB_FILTER.test(`${j.title} ${(j.categories || []).join(" ")}`)) continue;
              const plain = stripHtml(j.description || j.excerpt || "");
              const loc = (j.locationRestrictions || []).join(", ") || "Remote Worldwide";
              const contacts = extractPublicContactsFromHtmlOrText({
                content: j.description || plain,
                sourceUrl: link,
                method: "job_description",
              });
              out.push({
                role: j.title.trim(),
                company: j.companyName.trim(),
                companyDomain: "",
                location: loc,
                workMode: "remote",
                stipend: "As listed",
                opportunityType: detectOpportunityType(j.title, plain),
                source: "Startup Career",
                feedSourceKey: "himalayas",
                sourceUrl: canonicalizeJobUrl(link),
                applyUrl: link,
                atsProvider: "",
                atsJobId: "",
                techStack: Array.from(
                  new Set([...(j.categories || []).slice(0, 4), ...extractTechStackFromText(plain)])
                ).slice(0, 8),
                jdSummary: (j.excerpt || plain).slice(0, 500),
                jdRawText: plain.slice(0, 4000),
                publishedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : "",
                expiresAt: j.expiryDate ? new Date(j.expiryDate * 1000).toISOString() : undefined,
                sourceConfidence: 76,
                discoveredContacts: contacts,
              });
            }
            return out;
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),

      unstopRun
        ? (async () => {
            const terms = ["software", "developer", "backend", "machine learning", "frontend"];
            const termIdx = (cursors.unstop_term || 0) % terms.length;
            const searchTerm = terms[termIdx];
            const page = ((cursors.unstop_page || 0) % 3) + 1;
            const res = await safePublicFetch(
              `https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=30&page=${page}&oppstatus=open&searchTerm=${encodeURIComponent(searchTerm)}`,
              { timeoutMs: 4200 }
            );
            if (!res.ok) throw new Error(`Unstop HTTP ${res.status}`);
            const data = (await res.json()) as {
              data?: {
                data?: {
                  id?: number;
                  title?: string;
                  public_url?: string;
                  seo_url?: string;
                  end_date?: string;
                  start_date?: string;
                  updated_at?: string;
                  region?: string;
                  jobDetail?: { locations?: string[]; type?: string; salary_details?: { min_salary?: number; max_salary?: number } };
                  organisation?: { name?: string };
                  filters?: { name?: string }[];
                  details?: string;
                }[];
              };
            };
            const rows = data.data?.data || [];
            nextCursors.unstop_term = (termIdx + 1) % terms.length;
            nextCursors.unstop_page = termIdx + 1 >= terms.length ? page % 3 : (cursors.unstop_page || 0);
            const out: DiscoveredJobCandidate[] = [];
            for (const j of rows) {
              const title = (j.title || "").trim();
              const company = (j.organisation?.name || "").trim();
              const relUrl = j.public_url || j.seo_url || (j.id ? `internships/${j.id}` : "");
              if (!title || !company || !relUrl) continue;
              const fullUrl = relUrl.startsWith("http")
                ? relUrl
                : `https://unstop.com/${relUrl.replace(/^\/+/, "")}`;
              const filterNames = (j.filters || []).map((f) => f.name || "").join(" ");
              if (!TECH_JOB_FILTER.test(`${title} ${filterNames}`)) continue;
              const plain = stripHtml(j.details || `${title} ${filterNames}`);
              const locs = (j.jobDetail?.locations || []).filter(Boolean).join(", ");
              const rawLocStr = locs || (j.region ? String(j.region) : "India");
              const locationStr = /^online$/i.test(rawLocStr.trim())
                ? "Remote India"
                : rawLocStr;
              if (
                !/\b(remote|wfh|online|india)\b/i.test(locationStr) &&
                !isIndiaFriendlyPortalQuery(locationStr, plain)
              ) {
                continue;
              }
              const minSal = j.jobDetail?.salary_details?.min_salary;
              const maxSal = j.jobDetail?.salary_details?.max_salary;
              const stipendStr =
                minSal || maxSal
                  ? `₹${minSal || maxSal}${maxSal && minSal && maxSal !== minSal ? `-₹${maxSal}` : ""}/mo`
                  : "As listed on Unstop";
              out.push({
                role: title,
                company,
                companyDomain: "",
                location: locationStr,
                workMode: /remote|wfh|work from home|online/i.test(`${locationStr} ${rawLocStr} ${plain}`)
                  ? "remote"
                  : "any",
                stipend: stipendStr,
                opportunityType: "internship",
                source: "Unstop",
                feedSourceKey: "unstop",
                sourceUrl: canonicalizeJobUrl(fullUrl),
                applyUrl: fullUrl,
                atsProvider: "",
                atsJobId: String(j.id || ""),
                techStack: extractTechStackFromText(`${title} ${filterNames} ${plain}`),
                jdSummary: plain.slice(0, 500) || `${title} internship at ${company} (${locationStr})`,
                jdRawText: plain.slice(0, 4000),
                publishedAt: j.start_date || j.updated_at || "",
                expiresAt: j.end_date || undefined,
                sourceConfidence: 82,
                discoveredContacts: [],
              });
            }
            return out;
          })()
        : Promise.resolve<DiscoveredJobCandidate[]>([]),
    ]);

  const feedResults: [string, PromiseSettledResult<DiscoveredJobCandidate[]>, boolean][] = [
    ["remotive", remotiveRes, remotiveRun],
    ["arbeitnow", arbeitnowRes, arbeitnowRun],
    ["remoteok", remoteOkRes, remoteOkRun],
    ["jobicy", jobicyRes, jobicyRun],
    ["himalayas", himalayasRes, himalayasRun],
    ["unstop", unstopRes, unstopRun],
  ];

  for (const [key, res, didRun] of feedResults) {
    if (!didRun) {
      sourceMetrics[key] = { found: 0, status: "skipped_throttled" };
      continue;
    }
    if (res.status === "fulfilled") {
      jobs.push(...res.value);
      sourceMetrics[key] = { found: res.value.length, status: "checked" };
    } else {
      const msg = res.reason instanceof Error ? res.reason.message : "unavailable";
      errors.push(`${key}: ${msg}`);
      sourceMetrics[key] = { found: 0, status: "failed", error: msg };
    }
  }

  // Official public JSON API: Hacker News "Ask HN: Who is hiring?" (multi-thread cursor pagination 0..360)
  let hnCount = 0;
  try {
    const hnSearchRes = await safePublicFetch(
      "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=6",
      { timeoutMs: 3600 }
    );
    if (hnSearchRes.ok) {
      const searchJson = (await hnSearchRes.json()) as {
        hits?: { objectID?: string; title?: string; created_at?: string }[];
      };
      const hiringThreads = (searchJson.hits || []).filter(
        (h) => h.objectID && /who\s+is\s+hiring/i.test(h.title || "")
      );
      const threadIdx = (cursors.hn_thread || 0) % Math.max(1, Math.min(hiringThreads.length, 2));
      const threadHit = hiringThreads[threadIdx] || hiringThreads[0];
      if (threadHit?.objectID) {
        const itemRes = await safePublicFetch(
          `https://hn.algolia.com/api/v1/items/${threadHit.objectID}`,
          { timeoutMs: 4200 }
        );
        if (itemRes.ok) {
          const itemJson = (await itemRes.json()) as {
            children?: { id?: number; text?: string; created_at?: string }[];
          };
          // Put newest comments first so fresh replies within 30d are prioritized before older thread entries
          const allComments = [...(itemJson.children || [])].reverse();
          const cappedLen = Math.min(allComments.length, 360);
          const hnCursor = (cursors.hn_offset || 0) % Math.max(1, cappedLen);
          const pickedComments = [
            ...allComments.slice(0, 12),
            ...allComments.slice(hnCursor, hnCursor + 70),
          ];
          const nextHnOffset = cappedLen > 0 ? hnCursor + 70 : 0;
          if (nextHnOffset >= cappedLen) {
            nextCursors.hn_offset = 0;
            nextCursors.hn_thread = (threadIdx + 1) % Math.max(1, Math.min(hiringThreads.length, 3));
          } else {
            nextCursors.hn_offset = nextHnOffset;
            nextCursors.hn_thread = threadIdx;
          }

          const seenCommentId = new Set<number>();
          for (const ch of pickedComments) {
            if (ch.id && seenCommentId.has(ch.id)) continue;
            if (ch.id) seenCommentId.add(ch.id);
            const rawHtml = ch.text || "";
            const plain = stripHtml(decodeHtmlEntities(rawHtml));
            if (!plain || !TECH_JOB_FILTER.test(plain)) continue;
            if (/\b(seeking\s+work|who\s+wants\s+to\s+be\s+hired|available\s+for\s+hire|for\s+hire)\b/i.test(plain.slice(0, 220))) {
              continue;
            }
            const firstLine = plain.split(/\n|\r/)[0]?.trim() || "";
            const parts = firstLine.split("|").map((p) => p.trim()).filter(Boolean);
            const company = (parts[0] || "").slice(0, 60).trim();
            if (!company || company.length < 2 || company.split(/\s+/).length > 6 || /^seeking\s+work$/i.test(company)) continue;
            const rawRolePart =
              parts.find((p) => TECH_JOB_FILTER.test(p)) ||
              parts[1] ||
              "Software Engineer / Intern";
            const cleanedRolePart =
              rawRolePart
                .replace(/https?:\/\/\S+/gi, "")
                .replace(/^[:\-|\s]+/, "")
                .trim() || "Software / Full-Stack Engineer";
            const locPart =
              parts.find((p) =>
                /remote|india|worldwide|bangalore|bengaluru|delhi|noida|hyderabad|pune/i.test(p)
              ) || (/\bremote\b/i.test(plain) ? "Remote" : "Global");
            if (!/\b(remote|india|worldwide|anywhere|apac)\b/i.test(`${locPart} ${plain.slice(0, 400)}`)) {
              continue;
            }
            const threadUrl = `https://news.ycombinator.com/item?id=${ch.id || threadHit.objectID}`;
            const contacts = extractPublicContactsFromHtmlOrText({
              content: rawHtml.includes("@") ? rawHtml : plain,
              sourceUrl: threadUrl,
              method: "job_description",
            });
            const urlMatch = plain.match(/https?:\/\/[^\s<>"')]+/i);
            const inferredDomain =
              urlMatch?.[0] && !isJobPortalOrAtsDomain(normalizeDomain(urlMatch[0]))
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
              feedSourceKey: "hn_hiring",
              sourceUrl: canonicalizeJobUrl(threadUrl),
              applyUrl: urlMatch?.[0] || threadUrl,
              atsProvider: "",
              atsJobId: String(ch.id || ""),
              techStack: extractTechStackFromText(plain),
              jdSummary: plain.slice(0, 500),
              jdRawText: plain.slice(0, 4000),
              publishedAt: ch.created_at || threadHit.created_at || "",
              sourceConfidence: 80,
              discoveredContacts: contacts.map((c) => ({
                ...c,
                isOfficialDomain: Boolean(
                  inferredDomain && normalizeDomain(c.email.split("@")[1] || "") === inferredDomain
                ),
              })),
            });
            hnCount += 1;
          }
        }
      }
    }
    sourceMetrics.hn_hiring = { found: hnCount, status: "checked" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unavailable";
    errors.push(`HN Hiring: ${msg}`);
    sourceMetrics.hn_hiring = { found: 0, status: "failed", error: msg };
  }

  return { jobs, errors, nextCursors, sourceMetrics };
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
  const matchedPack = ROLE_QUERY_PACKS.find((p) => p.match.test(primaryRole));
  const roleHint = matchedPack
    ? matchedPack.queries[roundIndex % matchedPack.queries.length]
    : `"${primaryRole}"`;

  const queries = [
    `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com) ${roleHint}`,
    `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:apply.workable.com OR site:jobs.smartrecruiters.com) ("${primaryRole}" OR "Intern") India`,
  ];
  const selectedQuery = queries[roundIndex % queries.length];

  const results = await queryPublicWebSearch(selectedQuery, 12);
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

/**
 * Searches public search indexes across role-specific India internship portals,
 * startup boards, and recruiter hiring announcements (without bypassing logins/CAPTCHAs).
 */
export async function searchRolePortalJobs(
  roleNames: string[],
  roundIndex = 0
): Promise<{
  jobs: DiscoveredJobCandidate[];
  queriesExecuted: string[];
}> {
  if (roleNames.length === 0) return { jobs: [], queriesExecuted: [] };
  const primaryRole = roleNames[roundIndex % roleNames.length] || "Software Engineer Intern";
  const matchedPack = ROLE_QUERY_PACKS.find((p) => p.match.test(primaryRole));
  const roleQuery = matchedPack
    ? matchedPack.queries[roundIndex % matchedPack.queries.length]
    : `"${primaryRole}" internship India`;

  const portalQueries = [
    roleQuery,
    `(site:internshala.com/internship OR site:unstop.com/internships OR site:wellfound.com/jobs OR site:cutshort.io/job OR site:internship.aicte-india.org) "${primaryRole}"`,
    `(site:linkedin.com/posts OR site:workatastartup.com) "hiring" ("intern" OR "fresher") "${primaryRole}" ("@" OR India)`,
  ];

  // Run at most 2 lightweight search queries per cycle to keep discovery fast (<8s total)
  const selectedQueries = [
    portalQueries[roundIndex % portalQueries.length],
    portalQueries[(roundIndex + 1) % portalQueries.length],
  ];

  const jobs: DiscoveredJobCandidate[] = [];
  const seenUrl = new Set<string>();
  const searchResults = await Promise.allSettled(
    selectedQueries.map((q) => queryPublicWebSearch(q, 8))
  );

  for (const res of searchResults) {
    if (res.status !== "fulfilled") continue;
    for (const hit of res.value) {
      const canon = canonicalizeJobUrl(hit.url);
      if (!canon || seenUrl.has(canon)) continue;
      seenUrl.add(canon);

      const titleText = (hit.title || "").trim();
      const snippetText = (hit.snippet || "").trim();
      const combined = `${titleText} ${snippetText}`;
      if (!TECH_JOB_FILTER.test(combined)) continue;

      const host = normalizeDomain(hit.url);
      const isPortal = isJobPortalOrAtsDomain(host);
      // Try parsing "<Role> at <Company>" or "<Company> hiring <Role>"
      let company = "";
      let role = titleText.split(" - ")[0]?.split(" | ")[0]?.trim() || primaryRole;
      const atMatch = titleText.match(/^(.{3,70}?)\s+(?:at|@|-)\s+([A-Z][A-Za-z0-9&.\s]{1,50}?)(?:\s*[|\-–]|$)/i);
      if (atMatch) {
        role = atMatch[1].trim();
        company = atMatch[2].trim();
      } else if (!isPortal && host) {
        const root = host.split(".")[0] || "";
        company = root ? root.charAt(0).toUpperCase() + root.slice(1) : "";
      } else {
        const hiringMatch = combined.match(/\b([A-Z][A-Za-z0-9&.]{2,30})\s+is\s+hiring\b/);
        if (hiringMatch) company = hiringMatch[1].trim();
      }
      if (!company || company.length < 2) continue;

      const contacts = extractPublicContactsFromHtmlOrText({
        content: combined,
        sourceUrl: hit.url,
        companyDomain: !isPortal ? host : undefined,
        method: /linkedin\.com|news\.ycombinator\.com/i.test(host)
          ? "job_description"
          : "official_careers",
      });

      const locMatch = combined.match(
        /\b(Remote India|India Remote|Work from Home|Remote|Noida|Greater Noida|Delhi NCR|Gurgaon|Gurugram|Bengaluru|Bangalore|Hyderabad|Pune|Mumbai|India)\b/i
      );

      jobs.push({
        role: role.slice(0, 95),
        company: company.slice(0, 65),
        companyDomain: !isPortal ? host : "",
        location: locMatch?.[1] || "India / Remote",
        workMode: /\bremote|work from home|wfh\b/i.test(combined) ? "remote" : "any",
        stipend: "As listed",
        opportunityType: detectOpportunityType(role, combined),
        source: /linkedin\.com/i.test(host)
          ? "LinkedIn"
          : /unstop\.com/i.test(host)
            ? "Unstop"
            : /wellfound\.com/i.test(host)
              ? "Wellfound"
              : /internshala|cutshort|aicte/i.test(host)
                ? "Startup Career"
                : "Official Site",
        feedSourceKey: "portal_search",
        sourceUrl: canon,
        applyUrl: hit.url,
        atsProvider: "",
        atsJobId: "",
        techStack: extractTechStackFromText(combined),
        jdSummary: snippetText.slice(0, 480) || titleText,
        jdRawText: `${titleText}\n${snippetText}`.slice(0, 4000),
        publishedAt: "",
        sourceConfidence: contacts.length > 0 ? 82 : 70,
        discoveredContacts: contacts,
      });
    }
  }

  return { jobs, queriesExecuted: selectedQueries };
}

export async function fetchPublicStartupDiscovery(
  roundIndex = 0,
  cursorOffset = 0
): Promise<{
  targets: DiscoveredAtsTarget[];
  directJobs: DiscoveredJobCandidate[];
  nextCursor: number;
  startupsScanned: number;
}> {
  const targets: DiscoveredAtsTarget[] = [];
  const directJobs: DiscoveredJobCandidate[] = [];
  let nextCursor = cursorOffset;
  let startupsScanned = 0;
  try {
    const res = await safePublicFetch(
      "https://yc-oss.github.io/api/companies/hiring.json",
      { timeoutMs: 3600 }
    );
    if (!res.ok) return { targets, directJobs, nextCursor, startupsScanned };
    const rows = (await res.json()) as {
      name?: string;
      website?: string;
      one_liner?: string;
      isHiring?: boolean;
      tags?: string[];
      regions?: string[];
    }[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return { targets, directJobs, nextCursor, startupsScanned };
    }

    const techRows = rows.filter((r) => {
      if (!r.name || !r.website) return false;
      const hay = `${(r.tags || []).join(" ")} ${(r.regions || []).join(" ")} ${r.one_liner || ""}`.toLowerCase();
      return /ai|saas|developer|b2b|fintech|cloud|data|remote|india|api|software/i.test(hay) || true;
    });
    const maxPool = Math.max(1, Math.min(techRows.length, 400));
    const sliceSize = 8;
    const base = cursorOffset > 0 ? cursorOffset : roundIndex * sliceSize;
    const start = base % maxPool;
    const slice = techRows.slice(start, start + sliceSize);
    nextCursor = (start + sliceSize) % maxPool;
    startupsScanned = slice.length;

    await Promise.allSettled(
      slice.map(async (c) => {
        const domain = normalizeDomain(c.website || "");
        if (!domain || isJobPortalOrAtsDomain(domain)) return;
        const pageContacts: ExtractedPublicContact[] = [];
        let foundCareersUrl = "";
        let foundAts = false;
        let combinedPlain = c.one_liner || "";

        for (const p of [
          `https://${domain}/careers`,
          `https://${domain}/jobs`,
          `https://${domain}/contact`,
        ]) {
          try {
            const r = await safePublicFetch(p, { timeoutMs: 2400 });
            if (!r.ok) continue;
            if (!foundCareersUrl && (p.endsWith("/careers") || p.endsWith("/jobs"))) {
              foundCareersUrl = r.url || p;
            }
            const html = await r.text();
            combinedPlain += ` ${stripHtml(html).slice(0, 1200)}`;
            const detected = detectAtsFromHtml(html, p);
            for (const d of detected) {
              foundAts = true;
              targets.push({
                ...d,
                companyName: c.name || d.companyName,
                companyDomain: domain,
                careersUrl: p,
              });
            }
            pageContacts.push(
              ...extractPublicContactsFromHtmlOrText({
                content: html,
                sourceUrl: r.url || p,
                companyDomain: domain,
                method: p.endsWith("/contact") ? "official_contact" : "official_careers",
              })
            );
            if (foundAts && pageContacts.some((ct) => ct.isOfficialDomain)) break;
          } catch {
            // Skip unreachable startup page
          }
        }

        // If startup published explicit hiring/careers/intern text + official email without external ATS board, emit direct Startup Career candidate
        const eligibleRemoteIndia =
          /\b(remote|india|worldwide|apac|global|intern|engineer|developer)\b/i.test(
            `${(c.regions || []).join(" ")} ${combinedPlain}`
          );
        if (!foundAts && pageContacts.length > 0 && eligibleRemoteIndia && TECH_JOB_FILTER.test(combinedPlain)) {
          const url = foundCareersUrl || `https://${domain}/careers`;
          directJobs.push({
            role: `${c.name} Software / AI Engineering Intern`,
            company: c.name || domain,
            companyDomain: domain,
            location: (c.regions || []).join(", ") || "Remote",
            workMode: "remote",
            stipend: "Startup Competitive",
            opportunityType: /intern/i.test(combinedPlain) ? "internship" : "fulltime",
            source: "Startup Career",
            feedSourceKey: "yc_startups",
            sourceUrl: canonicalizeJobUrl(url),
            applyUrl: url,
            atsProvider: "",
            atsJobId: "",
            techStack: extractTechStackFromText(combinedPlain),
            jdSummary: `${c.one_liner || ""} ${combinedPlain}`.replace(/\s+/g, " ").trim().slice(0, 480),
            jdRawText: combinedPlain.slice(0, 3500),
            publishedAt: "",
            sourceConfidence: 80,
            discoveredContacts: pageContacts,
          });
        }
      })
    );
  } catch {
    // Graceful degrade if startup directory unavailable
  }
  return { targets, directJobs, nextCursor, startupsScanned };
}

export async function fetchPublicStartupAtsTargets(
  roundIndex = 0
): Promise<DiscoveredAtsTarget[]> {
  const res = await fetchPublicStartupDiscovery(roundIndex, roundIndex * 8);
  return res.targets;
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
  checkedAt: string;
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
      { url: `${origin}/jobs`, method: "official_careers" },
      { url: `${origin}/join-us`, method: "official_careers" },
      { url: `${origin}/contact`, method: "official_contact" },
      { url: `${origin}/about`, method: "official_about_team" },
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
    checkedAt: new Date().toISOString(),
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
