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
import {
  evaluateJobAgainstRoles,
  type MatchBreakdown,
} from "./matching-engine.js";
import {
  crawlOfficialCareerDomain,
  enrichCompanyWebsiteAndHrContacts,
  fetchPermittedJobFeeds,
  fetchPublicStartupDiscovery,
  searchRolePortalJobs,
  searchSerperAtsBoards,
  type SourceFetchMetric,
} from "./search-discovery.js";
import { validatePublicHttpUrl } from "./security-net.js";
import type {
  JobSource,
  RoleResumeRecord,
  SourceBreakdownEntry,
  WorkMode,
} from "./store.js";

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
  contactCheckedAt: string;
  contactDiscoveryMethod:
    | "job_description"
    | "official_careers"
    | "official_contact"
    | "official_about_team";
  contactEvidenceSnippet: string;
  freshnessDays: number | null;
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
  freshListings: number;
  expiredSkipped: number;
  activeInternships: number;
  relevantMatches: number;
  duplicatesRemoved: number;
  websitesChecked: number;
  verifiedContacts: number;
  sourceBreakdown: SourceBreakdownEntry[];
  nextCursors: Record<string, number>;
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
  sourceCursors?: Record<string, number>;
  throttledSources?: string[];
  recentlyCheckedCompanyDomains?: Set<string>;
  recentOutreachCompanies?: Set<string>;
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
  let websitesChecked = 0;
  const rawCandidates: DiscoveredJobCandidate[] = [];
  const nextCursors: Record<string, number> = { ...(params.sourceCursors || {}) };
  const sourceStats = new Map<string, SourceBreakdownEntry>();
  const ensureStat = (key: string): SourceBreakdownEntry => {
    const existing = sourceStats.get(key);
    if (existing) return existing;
    const entry: SourceBreakdownEntry = {
      source: key,
      listingsFound: 0,
      freshListings: 0,
      expiredSkipped: 0,
      relevantMatches: 0,
      uniqueCompanies: 0,
      verifiedContacts: 0,
      duplicatesSkipped: 0,
      throttled: false,
      status: "checked",
    };
    sourceStats.set(key, entry);
    return entry;
  };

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
    websitesChecked += 1;
    for (const j of crawled.jobs) {
      j.feedSourceKey = j.feedSourceKey || "official_url";
      rawCandidates.push(j);
    }
    const st = ensureStat("official_url");
    st.listingsFound += crawled.jobs.length;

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
    // 2. Zero-manual-URL autonomous cursor-paginated fan-out across Portals, Startup Directories, Feeds & Search
    const effectiveRound =
      typeof params.roundIndex === "number" ? params.roundIndex : rotatingCursor++;
    const roleNames = rolePool.map((r) => r.roleName);
    const throttled = new Set(params.throttledSources || []);

    const [feedResult, serperTargets, portalSearchOut, startupDiscovery] =
      await Promise.all([
        fetchPermittedJobFeeds({
          cursors: nextCursors,
          throttledSources: params.throttledSources,
          roundIndex: effectiveRound,
        }),
        searchSerperAtsBoards(roleNames, effectiveRound),
        throttled.has("portal_search") && effectiveRound % 3 !== 0
          ? Promise.resolve({ jobs: [], queriesExecuted: [] })
          : searchRolePortalJobs(roleNames, effectiveRound),
        fetchPublicStartupDiscovery(effectiveRound, nextCursors.yc_startups || 0),
      ]);

    errors.push(...feedResult.errors);
    rawCandidates.push(...feedResult.jobs);
    Object.assign(nextCursors, feedResult.nextCursors);
    nextCursors.yc_startups = startupDiscovery.nextCursor;

    for (const [sKey, metric] of Object.entries<SourceFetchMetric>(feedResult.sourceMetrics)) {
      const st = ensureStat(sKey);
      st.status = metric.status;
      st.throttled = metric.status === "skipped_throttled";
      st.listingsFound += metric.found;
      const curVal =
        sKey === "hn_hiring"
          ? nextCursors.hn_offset
          : nextCursors[sKey] ?? nextCursors[`${sKey}_page`];
      if (typeof curVal === "number") st.nextCursor = curVal;
    }

    if (portalSearchOut.jobs.length > 0 || !throttled.has("portal_search")) {
      const pStat = ensureStat("portal_search");
      pStat.status =
        throttled.has("portal_search") && effectiveRound % 3 !== 0
          ? "skipped_throttled"
          : "checked";
      pStat.throttled = pStat.status === "skipped_throttled";
      pStat.listingsFound += portalSearchOut.jobs.length;
      rawCandidates.push(...portalSearchOut.jobs);
    }

    if (startupDiscovery.directJobs.length > 0) {
      const ycStat = ensureStat("yc_startups");
      ycStat.listingsFound += startupDiscovery.directJobs.length;
      ycStat.nextCursor = startupDiscovery.nextCursor;
      rawCandidates.push(...startupDiscovery.directJobs);
    } else if (startupDiscovery.startupsScanned > 0) {
      const ycStat = ensureStat("yc_startups");
      ycStat.nextCursor = startupDiscovery.nextCursor;
    }

    // Ensure explicitly requested ATS targets are ALWAYS scanned first; paginate ATS seed pool cleanly via cursor
    const forcedTargets = new Map<string, DiscoveredAtsTarget>();
    for (const t of params.extraAtsTargets || []) {
      const k = `${t.provider}:${t.slug}`;
      if (!forcedTargets.has(k)) forcedTargets.set(k, t);
    }

    const poolCandidates: DiscoveredAtsTarget[] = [
      ...serperTargets,
      ...startupDiscovery.targets,
      ...PUBLIC_ATS_SEEDS,
    ];
    const uniquePool = new Map<string, DiscoveredAtsTarget>();
    for (const t of poolCandidates) {
      const k = `${t.provider}:${t.slug}`;
      if (!forcedTargets.has(k) && !uniquePool.has(k)) uniquePool.set(k, t);
    }

    const allPoolList = Array.from(uniquePool.values());
    const sliceCount = 12;
    const atsCursor = nextCursors.ats_seeds || 0;
    const startIdx =
      allPoolList.length > sliceCount
        ? atsCursor % allPoolList.length
        : 0;
    const atsSlice: DiscoveredAtsTarget[] = [...forcedTargets.values()];
    const remainingSlots = Math.max(0, sliceCount - atsSlice.length);
    for (let i = 0; i < Math.min(remainingSlots, allPoolList.length); i++) {
      atsSlice.push(allPoolList[(startIdx + i) % allPoolList.length]);
    }
    nextCursors.ats_seeds =
      allPoolList.length > 0 ? (startIdx + remainingSlots) % allPoolList.length : 0;

    const atsStat = ensureStat("ats_boards");
    atsStat.nextCursor = nextCursors.ats_seeds;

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
        for (const j of r.value) {
          j.feedSourceKey = j.feedSourceKey || "ats_boards";
          rawCandidates.push(j);
        }
        atsStat.listingsFound += r.value.length;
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

  // 3. Cross-platform Deduplication + Freshness Gate + JD-First Weighted Matching BEFORE Website Crawls
  const seenHashes = new Set<string>(params.existingJobHashes || []);
  const seenUrls = new Set<string>();
  const acceptedByCompany = new Map<string, RawDiscoveredRole[]>();
  const emailedCompanies = new Set<string>(params.recentOutreachCompanies || []);
  const results: RawDiscoveredRole[] = [];

  let activeInternships = 0;
  let freshListings = 0;
  let expiredSkipped = 0;
  let duplicatesRemoved = 0;
  let verifiedContacts = 0;
  const nowIso = new Date().toISOString();

  const enrichmentCache = new Map<
    string,
    Awaited<ReturnType<typeof enrichCompanyWebsiteAndHrContacts>>
  >();

  // First pass: evaluate freshness (prefer 0-7d, allow up to 30d) + JD eligibility BEFORE crawling websites
  const matchedPool: {
    cand: DiscoveredJobCandidate;
    evaluated: ReturnType<typeof evaluateJobAgainstRoles>;
    cleanUrl: string;
    jobHash: string;
    normTitle: string;
    srcKey: string;
  }[] = [];

  for (const cand of rawCandidates) {
    if (cand.opportunityType === "internship") activeInternships += 1;
    const srcKey = cand.feedSourceKey || "ats_boards";
    const srcStat = ensureStat(srcKey);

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
      srcStat.duplicatesSkipped += 1;
      continue;
    }

    const evaluated = evaluateJobAgainstRoles(
      {
        title: cand.role,
        jdSummary: cand.jdSummary,
        jdRawText: cand.jdRawText,
        techStack: cand.techStack,
        location: cand.location,
        opportunityType: cand.opportunityType,
        workMode: cand.workMode,
        publishedAt: cand.publishedAt,
        expiresAt: cand.expiresAt,
      },
      rolePool,
      30
    );

    if (evaluated.breakdown.freshnessBucket === "expired_old") {
      expiredSkipped += 1;
      srcStat.expiredSkipped += 1;
      continue;
    }
    if (
      evaluated.breakdown.freshnessBucket === "fresh_7d" ||
      evaluated.breakdown.freshnessBucket === "recent_30d"
    ) {
      freshListings += 1;
      srcStat.freshListings += 1;
    }

    if (!evaluated.breakdown.eligible || !evaluated.roleProfile) {
      continue;
    }

    seenUrls.add(cleanUrl);
    seenHashes.add(jobHash);
    srcStat.relevantMatches += 1;
    matchedPool.push({ cand, evaluated, cleanUrl, jobHash, normTitle, srcKey });
  }

  // Prioritize fresh (<=7d) postings first, then internships, then higher score
  const bucketRank: Record<NonNullable<MatchBreakdown["freshnessBucket"]>, number> = {
    fresh_7d: 3,
    unknown_date: 2,
    recent_30d: 1,
    expired_old: 0,
  };
  matchedPool.sort((a, b) => {
    const aBucket = a.evaluated.breakdown.freshnessBucket || "unknown_date";
    const bBucket = b.evaluated.breakdown.freshnessBucket || "unknown_date";
    const bDiff = bucketRank[bBucket] - bucketRank[aBucket];
    if (bDiff !== 0) return bDiff;
    const aIntern = a.cand.opportunityType === "internship" ? 1 : 0;
    const bIntern = b.cand.opportunityType === "internship" ? 1 : 0;
    if (aIntern !== bIntern) return bIntern - aIntern;
    return b.evaluated.matchScore - a.evaluated.matchScore;
  });

  const shortlisted = matchedPool.slice(0, 24);
  const recentCheckedDomains = params.recentlyCheckedCompanyDomains || new Set<string>();

  // Enrich unique companies ONCE (skip websites already checked within 7 days or recently emailed)
  const domainsToEnrich: { compKey: string; company: string; companyDomain: string; applyUrl: string }[] = [];
  const seenEnrichKeys = new Set<string>();
  for (const item of shortlisted) {
    if (item.cand.discoveredContacts.length > 0 || params.careerUrl) continue;
    const compKey = normalizeCompanyName(item.cand.company) || (item.cand.companyDomain || item.cand.company).toLowerCase();
    const normDom = normalizeDomain(item.cand.companyDomain);
    if (emailedCompanies.has(compKey)) continue;
    if (normDom && recentCheckedDomains.has(normDom)) continue;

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
        if (s.value.out.pagesChecked > 0) websitesChecked += 1;
        careerPagesChecked += s.value.out.pagesChecked;
      }
    }
  }

  for (const item of shortlisted) {
    const { cand, evaluated, cleanUrl, jobHash, normTitle, srcKey } = item;
    const compKey = normalizeCompanyName(cand.company) || (cand.companyDomain || cand.company).toLowerCase();
    const existingForComp = acceptedByCompany.get(compKey) || [];
    if (existingForComp.length >= 2) {
      duplicatesRemoved += 1;
      ensureStat(srcKey).duplicatesSkipped += 1;
      continue;
    }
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
      ensureStat(srcKey).duplicatesSkipped += 1;
      continue;
    }

    let companyDomainResolved = normalizeDomain(cand.companyDomain || cand.sourceUrl);
    let companySummary = "";
    let industry = "";
    let topContact = cand.discoveredContacts[0];
    let contactCheckedAt = topContact ? nowIso : "";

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
        contactCheckedAt = enriched.checkedAt || nowIso;
        if (enriched.contacts.length > 0) {
          topContact = enriched.contacts[0];
        }
      }
    }

    const companyAlreadyTargetedForEmail = emailedCompanies.has(compKey);
    const verified = companyAlreadyTargetedForEmail
      ? {
          email: "",
          status: "no_public_contact" as ContactVerificationStatus,
          details: {
            syntaxValid: false,
            domainValid: false,
            mxValid: false,
            suppressed: false,
            publicSource: false,
            reason:
              "Company already contacted within 14 days or assigned another primary role in this batch — saved for Apply Link only.",
          },
        }
      : await verifyContactEmail({
          email: topContact?.email || "",
          isPublishedPublicly: Boolean(topContact),
          isOfficialDomain: Boolean(topContact?.isOfficialDomain),
          suppressedEmails: params.suppressedEmails,
          suppressedDomains: params.suppressedDomains,
        });

    if (verified.status === "verified_public") {
      verifiedContacts += 1;
      ensureStat(srcKey).verifiedContacts += 1;
      emailedCompanies.add(compKey);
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
      contactName: companyAlreadyTargetedForEmail ? "" : topContact?.recruiterName || "",
      contactDesignation: companyAlreadyTargetedForEmail ? "" : topContact?.designation || "",
      contactSourceUrl: topContact?.sourceUrl || cleanUrl,
      contactCheckedAt: contactCheckedAt || nowIso,
      contactDiscoveryMethod: topContact?.discoveryMethod || "job_description",
      contactEvidenceSnippet: topContact?.evidenceSnippet || "",
      freshnessDays: evaluated.breakdown.freshnessDays ?? null,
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
      freshListings,
      expiredSkipped,
      activeInternships,
      relevantMatches: results.length,
      duplicatesRemoved,
      websitesChecked,
      verifiedContacts,
      sourceBreakdown: Array.from(sourceStats.values()),
      nextCursors,
      errors,
    },
  };
}
