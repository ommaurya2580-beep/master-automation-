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
  fetchPermittedJobFeeds,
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
export async function runAutonomousDiscoveryPipeline(params: {
  roles: RoleResumeRecord[];
  careerUrl?: string;
  existingJobHashes?: Set<string>;
  suppressedEmails?: Set<string>;
  suppressedDomains?: Set<string>;
  extraAtsTargets?: DiscoveredAtsTarget[];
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
    // 2. Zero-manual-URL autonomous fan-out across ATS APIs, Permitted Feeds & Search
    const roleNames = rolePool.map((r) => r.roleName);
    const [feedResult, serperTargets] = await Promise.all([
      fetchPermittedJobFeeds(),
      searchSerperAtsBoards(roleNames),
    ]);
    errors.push(...feedResult.errors);
    rawCandidates.push(...feedResult.jobs);

    const combinedAtsTargets: DiscoveredAtsTarget[] = [
      ...(params.extraAtsTargets || []),
      ...serperTargets,
      ...PUBLIC_ATS_SEEDS,
    ];
    // Deduplicate ATS targets & bound per-run count for serverless latency safety
    const uniqueTargets = new Map<string, DiscoveredAtsTarget>();
    for (const t of combinedAtsTargets) {
      const k = `${t.provider}:${t.slug}`;
      if (!uniqueTargets.has(k)) uniqueTargets.set(k, t);
    }

    const atsSlice = Array.from(uniqueTargets.values()).slice(0, 8);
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

    // Near-duplicate check within same company (JD trigram similarity >= 0.85)
    const compKey = normalizeCompanyName(cand.company) || domainOrName.toLowerCase();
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

    // Evaluate with Weighted 35/25/15/10/5/10 Formula + Hard Eligibility Gate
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
      continue; // Hard gate or < 55 reject
    }

    // 4. Honest Public HR Contact Extraction & 6-State DNS MX Verification (NEVER guess email!)
    const topContact = cand.discoveredContacts[0];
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

    seenUrls.add(cleanUrl);
    seenHashes.add(jobHash);

    const record: RawDiscoveredRole = {
      role: cand.role,
      company: cand.company,
      companyDomain: normalizeDomain(cand.companyDomain || cand.sourceUrl),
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
      jobHash,
      normalizedTitle: normTitle,
      sourceReferences: [{ source: cand.source, url: cleanUrl, discoveredAt: nowIso }],
      matchedRole: evaluated.roleProfile,
      matchScore: evaluated.matchScore,
      matchBreakdown: evaluated.breakdown,
    };

    results.push(record);
    acceptedByCompany.set(compKey, [...existingForComp, record]);
    if (results.length >= 20) break;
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
