import {
  type DiscoveredAtsTarget,
  type DiscoveredJobCandidate,
  fetchJobsFromAtsTarget,
  PUBLIC_ATS_SEEDS,
} from "./ats-discovery.js";
import {
  type ContactVerificationStatus,
  verifyContactEmail,
} from "./contact-verifier.js";
import {
  canonicalizeJobUrl,
  computeJobHash,
  normalizeCompanyName,
  normalizeDomain,
  normalizeJobTitle,
  trigramSimilarity,
} from "./dedup.js";
import { evaluateJobAgainstRoles, type MatchBreakdown } from "./matching-engine.js";
import {
  crawlOfficialCareerDomain,
  enrichCompanyWebsiteAndHrContacts,
  fetchPermittedJobFeeds,
  fetchPublicStartupAtsTargets,
  searchSerperAtsBoards,
} from "./search-discovery.js";
import { validatePublicHttpUrl } from "./security-net.js";
import type { JobSource, RoleResumeRecord, WorkMode } from "./store.js";

export interface RawDiscoveredRole {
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
  atsProvider: string;
  atsJobId: string;
  techStack: string[];
  recipientEmail: string;
  contactName: string;
  contactDesignation: string;
  contactSourceUrl: string;
  contactDiscoveryMethod:
    | "job_description"
    | "official_careers"
    | "official_contact"
    | "official_about_team";
  contactEvidenceSnippet: string;
  verificationStatus: ContactVerificationStatus;
  verificationDetails: Record<string, unknown>;
  jdSummary: string;
  jdRawText: string;
  publishedAt: string;
  sourceConfidence: number;
  companySummary?: string;
  industry?: string;
  jobHash: string;
  normalizedTitle: string;
  sourceReferences: { source: string; url: string; discoveredAt: string }[];
  matchedRole: RoleResumeRecord;
  matchScore: number;
  matchBreakdown: MatchBreakdown;
}

export interface DiscoveryRunTelemetry {
  companiesDiscovered: number;
  careerPagesChecked: number;
  listingsFound: number;
  activeInternships: number;
  relevantMatches: number;
  duplicatesRemoved: number;
  verifiedContacts: number;
  errors: string[];
}

export async function crawlOfficialCareerUrl(
  url: string
): Promise<DiscoveredJobCandidate[]> {
  const urlCheck = await validatePublicHttpUrl(url);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  const crawled = await crawlOfficialCareerDomain(urlCheck.url.toString());
  return crawled.jobs;
}

export async function crawlPublicStartupFeeds(): Promise<DiscoveredJobCandidate[]> {
  const { jobs } = await fetchPermittedJobFeeds();
  return jobs;
}

export function matchBestRoleProfile(
  raw: {
    role: string;
    jdSummary: string;
    techStack: string[];
    location?: string;
    opportunityType?: "internship" | "fulltime";
    workMode?: WorkMode;
  },
  roles: RoleResumeRecord[]
): { roleProfile: RoleResumeRecord; matchScore: number; breakdown: MatchBreakdown } {
  const evaluated = evaluateJobAgainstRoles(
    {
      title: raw.role,
      jdSummary: raw.jdSummary,
      techStack: raw.techStack,
      location: raw.location || "Remote",
      opportunityType: raw.opportunityType || "internship",
      workMode: raw.workMode || "any",
    },
    roles
  );
  return {
    roleProfile: evaluated.roleProfile || roles[0],
    matchScore: evaluated.matchScore,
    breakdown: evaluated.breakdown,
  };
}

/**
 * Full zero-manual-URL discovery pipeline:
 * 1. Validates optional careerUrl via SSRF firewall
 * 2. Scans Public ATS APIs (Greenhouse, Lever, Ashby) + Permitted Feeds (Remotive, Arbeitnow, RemoteOK)
 *    + optional Serper Search ATS targets + Official career sites
 * 3. Deduplicates companies & cross-platform jobs (canonical URL, ATS ID, SHA256 hash, trigram JD similarity)
 * 4. Scores & filters using weighted 35/25/15/10/5/10 matching + eligibility hard gate (reject < 55)
 * 5. Extracts ONLY publicly published contacts & runs honest DNS MX / risk / suppression checks
 */
let rotatingCursor = 0;

export async function runAutonomousDiscoveryPipeline(params: {
  roles: RoleResumeRecord[];
  careerUrl?: string;
  existingJobHashes?: Set<string>;
  suppressedEmails?: Set<string>;
  suppressedDomains?: Set<string>;
  extraAtsTargets?: DiscoveredAtsTarget[];
  roundIndex?: number;
}): Promise<{
  candidates: RawDiscoveredRole[];
  companyEntries: {
    normalizedName: string;
    normalizedDomain: string;
    officialWebsite: string;
    careersUrl: string;
    atsProvider: string;
    atsSlug: string;
  }[];
  telemetry: DiscoveryRunTelemetry;
}> {
  const activeRoles = params.roles.filter((r) => r.enabled);
  const rolePool = activeRoles.length > 0 ? activeRoles : params.roles;
  const errors: string[] = [];
  let careerPagesChecked = 0;
  const rawCandidates: DiscoveredJobCandidate[] = [];
  const companyMap = new Map<
    string,
    {
      normalizedName: string;
      normalizedDomain: string;
      officialWebsite: string;
      careersUrl: string;
      atsProvider: string;
      atsSlug: string;
    }
  >();

  // 1. Optional custom career URL (strict SSRF guard!)
  if (params.careerUrl && params.careerUrl.trim()) {
    const check = await validatePublicHttpUrl(params.careerUrl);
    if (!check.ok) {
      throw new Error(`Unsafe or invalid URL rejected: ${check.error}`);
    }
    const crawled = await crawlOfficialCareerDomain(check.url.toString());
    careerPagesChecked += crawled.pagesChecked;
    rawCandidates.push(...crawled.jobs);

    const domain = normalizeDomain(check.url.hostname);
    companyMap.set(domain, {
      normalizedName: normalizeCompanyName(domain.split(".")[0] || domain),
      normalizedDomain: domain,
      officialWebsite: `${check.url.protocol}//${check.url.host}`,
      careersUrl: check.url.toString(),
      atsProvider: crawled.atsTargetsDetected[0]?.provider || "",
      atsSlug: crawled.atsTargetsDetected[0]?.slug || "",
    });
  } else {
    // 2. Zero-manual-URL autonomous rotating fan-out across ATS APIs, Startup Directories, Feeds & Search
    const effectiveRound =
      typeof params.roundIndex === "number" ? params.roundIndex : rotatingCursor++;
    const roleNames = rolePool.map((r) => r.roleName);
    const [feedResult, serperTargets, startupTargets] = await Promise.all([
      fetchPermittedJobFeeds(),
      searchSerperAtsBoards(roleNames, effectiveRound),
      fetchPublicStartupAtsTargets(effectiveRound),
    ]);
    errors.push(...feedResult.errors);
    rawCandidates.push(...feedResult.jobs);

    // Ensure explicitly requested ATS targets are ALWAYS scanned first; rotate background pool cleanly
    const forcedTargets = new Map<string, DiscoveredAtsTarget>();
    for (const t of params.extraAtsTargets || []) {
      const k = `${t.provider}:${t.slug}`;
      if (!forcedTargets.has(k)) forcedTargets.set(k, t);
    }

    const poolCandidates: DiscoveredAtsTarget[] = [
      ...serperTargets,
      ...startupTargets,
      ...PUBLIC_ATS_SEEDS,
    ];
    const uniquePool = new Map<string, DiscoveredAtsTarget>();
    for (const t of poolCandidates) {
      const k = `${t.provider}:${t.slug}`;
      if (!forcedTargets.has(k) && !uniquePool.has(k)) uniquePool.set(k, t);
    }

    const allPoolList = Array.from(uniquePool.values());
    const sliceCount = 12;
    const startIdx =
      allPoolList.length > sliceCount
        ? (effectiveRound * 6) % allPoolList.length
        : 0;
    const atsSlice: DiscoveredAtsTarget[] = [...forcedTargets.values()];
    const remainingSlots = Math.max(0, sliceCount - atsSlice.length);
    for (let i = 0; i < Math.min(remainingSlots, allPoolList.length); i++) {
      atsSlice.push(allPoolList[(startIdx + i) % allPoolList.length]);
    }
    const atsResults = await Promise.allSettled(
      atsSlice.map(async (target) => {
        const jobs = await fetchJobsFromAtsTarget(target);
        careerPagesChecked += 1;
        if (target.companyDomain || target.slug) {
          const dom =
            normalizeDomain(target.companyDomain) || `${target.slug}.${target.provider}.io`;
          companyMap.set(dom, {
            normalizedName: normalizeCompanyName(target.companyName || target.slug),
            normalizedDomain: dom,
            officialWebsite: target.companyDomain ? `https://${target.companyDomain}` : "",
            careersUrl: target.careersUrl || "",
            atsProvider: target.provider,
            atsSlug: target.slug,
          });
        }
        return jobs;
      })
    );
    for (const r of atsResults) {
      if (r.status === "fulfilled") {
        rawCandidates.push(...r.value);
      } else {
        errors.push(`ATS scan error: ${r.reason instanceof Error ? r.reason.message : "failed"}`);
      }
    }
  }

  // Register companies discovered from feed candidates too
  for (const cand of rawCandidates) {
    const dom =
      normalizeDomain(cand.companyDomain) ||
      normalizeDomain(cand.sourceUrl) ||
      `${normalizeCompanyName(cand.company).replace(/\s+/g, "") || "company"}.unknown`;
    if (dom && !companyMap.has(dom)) {
      companyMap.set(dom, {
        normalizedName: normalizeCompanyName(cand.company) || cand.company.toLowerCase(),
        normalizedDomain: dom,
        officialWebsite: cand.companyDomain ? `https://${cand.companyDomain}` : "",
        careersUrl: cand.sourceUrl,
        atsProvider: cand.atsProvider,
        atsSlug: "",
      });
    }
  }

  // 3. Cross-platform Deduplication + Weighted Role Matching + Hard Gate
  const seenHashes = new Set<string>(params.existingJobHashes || []);
  const seenUrls = new Set<string>();
  const acceptedByCompany = new Map<string, RawDiscoveredRole[]>();
  const results: RawDiscoveredRole[] = [];

  let activeInternships = 0;
  let duplicatesRemoved = 0;
  let verifiedContacts = 0;
  const nowIso = new Date().toISOString();

  const enrichmentCache = new Map<
    string,
    Awaited<ReturnType<typeof enrichCompanyWebsiteAndHrContacts>>
  >();

  // Pre-filter eligible matches first, then enrich companies & discover HR contacts
  const matchedPool: {
    cand: DiscoveredJobCandidate;
    evaluated: ReturnType<typeof evaluateJobAgainstRoles>;
    cleanUrl: string;
    jobHash: string;
    normTitle: string;
  }[] = [];

  for (const cand of rawCandidates) {
    if (cand.opportunityType === "internship") activeInternships += 1;

    const cleanUrl = canonicalizeJobUrl(cand.sourceUrl);
    const domainOrName = cand.companyDomain || cand.company;
    const jobHash = computeJobHash({
      companyDomainOrName: domainOrName,
      title: cand.role,
      location: cand.location,
    });
    const normTitle = normalizeJobTitle(cand.role);

    if (seenUrls.has(cleanUrl) || seenHashes.has(jobHash)) {
      duplicatesRemoved += 1;
      continue;
    }

    const evaluated = evaluateJobAgainstRoles(
      {
        title: cand.role,
        jdSummary: cand.jdSummary,
        techStack: cand.techStack,
        location: cand.location,
        opportunityType: cand.opportunityType,
        workMode: cand.workMode,
      },
      rolePool
    );

    if (!evaluated.breakdown.eligible || !evaluated.roleProfile) {
      continue;
    }

    seenUrls.add(cleanUrl);
    seenHashes.add(jobHash);
    matchedPool.push({ cand, evaluated, cleanUrl, jobHash, normTitle });
  }

  // Prefer internships & items that don't yet have contacts enriched; cap batch for serverless speed
  matchedPool.sort((a, b) => {
    const aIntern = a.cand.opportunityType === "internship" ? 1 : 0;
    const bIntern = b.cand.opportunityType === "internship" ? 1 : 0;
    if (aIntern !== bIntern) return bIntern - aIntern;
    return b.evaluated.matchScore - a.evaluated.matchScore;
  });

  const shortlisted = matchedPool.slice(0, 24);
  // Pre-enrich unique companies missing JD contacts concurrently (batches of 4 for fast execution)
  const domainsToEnrich: { compKey: string; company: string; companyDomain: string; applyUrl: string }[] = [];
  const seenEnrichKeys = new Set<string>();
  for (const item of shortlisted) {
    if (item.cand.discoveredContacts.length > 0 || params.careerUrl) continue;
    const compKey = normalizeCompanyName(item.cand.company) || (item.cand.companyDomain || item.cand.company).toLowerCase();
    if (!seenEnrichKeys.has(compKey)) {
      seenEnrichKeys.add(compKey);
      domainsToEnrich.push({
        compKey,
        company: item.cand.company,
        companyDomain: item.cand.companyDomain,
        applyUrl: item.cand.applyUrl || item.cleanUrl,
      });
    }
    if (domainsToEnrich.length >= 12) break;
  }

  for (let i = 0; i < domainsToEnrich.length; i += 4) {
    const batch = domainsToEnrich.slice(i, i + 4);
    const settled = await Promise.allSettled(
      batch.map(async (b) => ({
        compKey: b.compKey,
        out: await enrichCompanyWebsiteAndHrContacts({
          companyName: b.company,
          companyDomain: b.companyDomain,
          applyUrl: b.applyUrl,
        }),
      }))
    );
    for (const s of settled) {
      if (s.status === "fulfilled") {
        enrichmentCache.set(s.value.compKey, s.value.out);
        careerPagesChecked += s.value.out.pagesChecked;
      }
    }
  }

  for (const item of shortlisted) {
    const { cand, evaluated, cleanUrl, jobHash, normTitle } = item;
    const compKey = normalizeCompanyName(cand.company) || (cand.companyDomain || cand.company).toLowerCase();
    const existingForComp = acceptedByCompany.get(compKey) || [];
    const nearDup = existingForComp.find(
      (prev) =>
        trigramSimilarity(prev.jdRawText || prev.jdSummary, cand.jdRawText || cand.jdSummary) >= 0.85
    );
    if (nearDup) {
      nearDup.sourceReferences.push({
        source: cand.source,
        url: cleanUrl,
        discoveredAt: nowIso,
      });
      duplicatesRemoved += 1;
      continue;
    }

    let companyDomainResolved = normalizeDomain(cand.companyDomain || cand.sourceUrl);
    let companySummary = "";
    let industry = "";
    let topContact = cand.discoveredContacts[0];

    if (!topContact && !params.careerUrl) {
      const enriched = enrichmentCache.get(compKey);
      if (enriched) {
        if (enriched.officialDomain) {
          companyDomainResolved = enriched.officialDomain;
          companyMap.set(enriched.officialDomain, {
            normalizedName: normalizeCompanyName(cand.company) || compKey,
            normalizedDomain: enriched.officialDomain,
            officialWebsite: enriched.officialWebsite,
            careersUrl: enriched.careersUrl || cleanUrl,
            atsProvider: cand.atsProvider,
            atsSlug: "",
          });
        }
        companySummary = enriched.companySummary;
        industry = enriched.industry;
        if (enriched.contacts.length > 0) {
          topContact = enriched.contacts[0];
        }
      }
    }

    // 4. Honest Public HR Contact Extraction & 6-State DNS MX Verification (NEVER guess email!)
    const verified = await verifyContactEmail({
      email: topContact?.email || "",
      isPublishedPublicly: Boolean(topContact),
      isOfficialDomain: Boolean(topContact?.isOfficialDomain),
      suppressedEmails: params.suppressedEmails,
      suppressedDomains: params.suppressedDomains,
    });

    if (verified.status === "verified_public" || verified.status === "mx_verified") {
      verifiedContacts += 1;
    }

    const record: RawDiscoveredRole = {
      role: cand.role,
      company: cand.company,
      companyDomain: companyDomainResolved,
      location: cand.location,
      workMode: cand.workMode,
      stipend: cand.stipend,
      opportunityType: cand.opportunityType,
      source: cand.source,
      sourceUrl: cleanUrl,
      applyUrl: cand.applyUrl || cleanUrl,
      atsProvider: cand.atsProvider,
      atsJobId: cand.atsJobId,
      techStack: cand.techStack,
      recipientEmail: verified.email,
      contactName: topContact?.recruiterName || "",
      contactDesignation: topContact?.designation || "",
      contactSourceUrl: topContact?.sourceUrl || cleanUrl,
      contactDiscoveryMethod: topContact?.discoveryMethod || "job_description",
      contactEvidenceSnippet: topContact?.evidenceSnippet || "",
      verificationStatus: verified.status,
      verificationDetails: verified.details,
      jdSummary: cand.jdSummary,
      jdRawText: cand.jdRawText,
      publishedAt: cand.publishedAt,
      sourceConfidence: cand.sourceConfidence,
      companySummary,
      industry,
      jobHash,
      normalizedTitle: normTitle,
      sourceReferences: [{ source: cand.source, url: cleanUrl, discoveredAt: nowIso }],
      matchedRole: evaluated.roleProfile!,
      matchScore: evaluated.matchScore,
      matchBreakdown: evaluated.breakdown,
    };

    results.push(record);
    acceptedByCompany.set(compKey, [...existingForComp, record]);
  }

  return {
    candidates: results,
    companyEntries: Array.from(companyMap.values()),
    telemetry: {
      companiesDiscovered: companyMap.size,
      careerPagesChecked,
      listingsFound: rawCandidates.length,
      activeInternships,
      relevantMatches: results.length,
      duplicatesRemoved,
      verifiedContacts,
      errors,
    },
  };
}
