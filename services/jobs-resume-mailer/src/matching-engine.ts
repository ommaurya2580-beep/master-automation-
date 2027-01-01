import type { OpportunityType, ParsedProfileRecord, RoleResumeRecord, WorkMode } from "./store.js";

export interface MatchCandidateJob {
  title: string;
  jdSummary: string;
  jdRawText?: string;
  techStack: string[];
  location: string;
  opportunityType: "internship" | "fulltime";
  workMode?: WorkMode;
  publishedAt?: string;
  expiresAt?: string;
}

export interface MatchBreakdown {
  skillsScore: number;
  roleScore: number;
  experienceScore: number;
  educationScore: number;
  locationScore: number;
  projectsScore: number;
  weightedTotal: number;
  tier: "Excellent Match" | "Good Match" | "Review Required" | "Reject";
  eligible: boolean;
  eligibilityReason: string;
  freshnessBucket?: "fresh_7d" | "recent_30d" | "unknown_date" | "expired_old";
  freshnessDays?: number | null;
}

export function cleanAtomicSkills(rawList: string[]): string[] {
  const out: string[] = [];
  const prefixStripRe = /^[a-zA-Z0-9\s&/+.-]{2,42}:\s*/;
  const multiHeaderRe =
    /\b(?:Machine Learning|Deep Learning & Computer Vision|Generative AI & LLMs|AI Automation|Data Processing & Databases|APIs & Tools|Programming Languages|Frontend|Backend|Frameworks|Databases)\s*:/gi;
  for (const raw of rawList || []) {
    const expanded = String(raw || "")
      .replace(multiHeaderRe, ",")
      .replace(prefixStripRe, "");
    for (const part of expanded.split(/[,;|/]+/)) {
      const cleaned = canonicalSkill(part);
      if (cleaned && cleaned.length >= 2 && cleaned.length <= 40) {
        out.push(cleaned);
      }
    }
  }
  return Array.from(new Set(out));
}

export function evaluateFreshnessAndExpiry(params: {
  title?: string;
  jdSummary?: string;
  publishedAt?: string;
  expiresAt?: string;
  maxAgeDays?: number;
}): {
  fresh: boolean;
  bucket: "fresh_7d" | "recent_30d" | "unknown_date" | "expired_old";
  ageDays: number | null;
  reason: string;
} {
  const hay = `${params.title || ""} ${params.jdSummary || ""}`;
  if (
    /\b(applications?\s+(?:are\s+)?closed|position\s+(?:has\s+been\s+)?filled|no\s+longer\s+accepting|job\s+(?:is\s+)?closed|expired\s+listing|hiring\s+paused)\b/i.test(
      hay
    )
  ) {
    return {
      fresh: false,
      bucket: "expired_old",
      ageDays: null,
      reason: "Rejected: listing explicitly states closed/expired/filled.",
    };
  }
  if (params.expiresAt) {
    const expMs = Date.parse(params.expiresAt);
    if (!Number.isNaN(expMs) && expMs < Date.now()) {
      return {
        fresh: false,
        bucket: "expired_old",
        ageDays: null,
        reason: "Rejected: application deadline has expired.",
      };
    }
  }
  const maxDays = params.maxAgeDays ?? 30;
  if (params.publishedAt) {
    const pubMs = Date.parse(params.publishedAt);
    if (!Number.isNaN(pubMs)) {
      const ageDays = Math.max(0, Math.floor((Date.now() - pubMs) / 86_400_000));
      if (ageDays > maxDays) {
        return {
          fresh: false,
          bucket: "expired_old",
          ageDays,
          reason: `Rejected: stale listing (${ageDays} days old > ${maxDays}d limit).`,
        };
      }
      return {
        fresh: true,
        bucket: ageDays <= 7 ? "fresh_7d" : "recent_30d",
        ageDays,
        reason: ageDays <= 7 ? `Fresh (${ageDays}d ago)` : `Recent (${ageDays}d ago)`,
      };
    }
  }
  return {
    fresh: true,
    bucket: "unknown_date",
    ageDays: null,
    reason: "Active date not explicitly stamped",
  };
}

const SKILL_ALIASES: Record<string, string> = {
  nodejs: "node.js",
  node: "node.js",
  reactjs: "react",
  nextjs: "next.js",
  expressjs: "express",
  ts: "typescript",
  js: "javascript",
  py: "python",
  postgres: "postgresql",
  pg: "postgresql",
  mongo: "mongodb",
  k8s: "kubernetes",
  tailwind: "tailwind css",
  tailwindcss: "tailwind css",
  rest: "rest api",
  restful: "rest api",
};

function canonicalSkill(raw: string): string {
  const clean = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const compacted = clean.replace(/[.\s_-]/g, "");
  return SKILL_ALIASES[compacted] || SKILL_ALIASES[clean] || clean;
}

function tokenSet(text: string): Set<string> {
  const stop = new Set(["the", "and", "for", "with", "intern", "developer", "engineer", "role", "opening"]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9+.#\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stop.has(t))
  );
}

function checkRoleFamilyFit(
  job: MatchCandidateJob,
  role: RoleResumeRecord,
  cleanedSkills: string[]
): { ok: boolean; reason: string } {
  const hay = `${job.title} ${job.jdSummary} ${job.techStack.join(" ")}`.toLowerCase();
  const rn = role.roleName.toLowerCase();

  // Reject unrelated niche language/enterprise silos unless explicitly in candidate skills
  const NICHE_STACKS = [
    "haskell",
    "erlang",
    "elixir",
    "cobol",
    "ruby on rails",
    "salesforce",
    "sap abap",
    "wordpress",
    "shopify",
    "ios developer",
    "swift",
    "unity",
  ];
  for (const niche of NICHE_STACKS) {
    if (
      new RegExp(`\\b${niche}\\b`, "i").test(job.title) &&
      !cleanedSkills.some((s) => s.includes(niche))
    ) {
      return { ok: false, reason: `Rejected: niche stack "${niche}" not in candidate role.` };
    }
  }

  // ML / AI / GenAI / NLP strictness: title match is NOT enough; JD must contain Python + real ML work
  if (/\b(machine learning|ml\b|ai engineer|genai|generative ai|nlp|data scien)/i.test(rn)) {
    const hasPython = /\bpython\b/i.test(hay);
    const hasMlWork =
      /\b(machine learning|deep learning|pytorch|tensorflow|scikit[- ]?learn|llm|rag|nlp|computer vision|neural|transformers|langchain|genai|hugging ?face|embeddings|fine[- ]?tun|model training|xgboost|opencv|yolo)\b/i.test(
        hay
      );
    if (!hasPython || !hasMlWork) {
      return {
        ok: false,
        reason: `Rejected for ML role: JD lacks real Python + ML/AI engineering requirements.`,
      };
    }
    return { ok: true, reason: "ML JD verified" };
  }

  // Frontend strictness
  if (/\b(frontend|front[- ]?end|react|next\.?js|ui developer)\b/i.test(rn)) {
    if (!/\b(react|next\.?js|typescript|javascript|frontend|front[- ]?end|html|css|tailwind|vue|ui|web)\b/i.test(hay)) {
      return { ok: false, reason: "Rejected: JD lacks frontend stack (React/Next/TS/JS/UI)." };
    }
    return { ok: true, reason: "Frontend JD verified" };
  }

  // Backend strictness
  if (/\b(backend|back[- ]?end|api developer|node|java|spring)\b/i.test(rn)) {
    if (!/\b(node\.?js|fastify|express|java|spring|python|fastapi|django|go|golang|api|backend|back[- ]?end|postgres|mysql|mongodb|sql|microservices|rest)\b/i.test(hay)) {
      return { ok: false, reason: "Rejected: JD lacks backend engineering stack." };
    }
    return { ok: true, reason: "Backend JD verified" };
  }

  // Fullstack strictness
  if (/\b(full[- ]?stack|mern|web developer)\b/i.test(rn)) {
    if (!/\b(react|next\.?js|node\.?js|typescript|javascript|full[- ]?stack|mern|api|web|postgres|mongodb|python)\b/i.test(hay)) {
      return { ok: false, reason: "Rejected: JD lacks full-stack web engineering stack." };
    }
    return { ok: true, reason: "Fullstack JD verified" };
  }

  return { ok: true, reason: "Role family verified" };
}

function checkEligibilityHardGate(
  job: MatchCandidateJob,
  role: RoleResumeRecord,
  profile: ParsedProfileRecord | null | undefined,
  maxAgeDays = 30
): {
  eligible: boolean;
  reason: string;
  freshness: ReturnType<typeof evaluateFreshnessAndExpiry>;
} {
  const jobHay = `${job.title} ${job.jdSummary}`.toLowerCase();
  const titleLower = job.title.toLowerCase();
  const roleType: OpportunityType = role.opportunityType || "both";

  const freshness = evaluateFreshnessAndExpiry({
    title: job.title,
    jdSummary: job.jdSummary,
    publishedAt: job.publishedAt,
    expiresAt: job.expiresAt,
    maxAgeDays,
  });
  if (!freshness.fresh) {
    return { eligible: false, reason: freshness.reason, freshness };
  }

  // 0. Non-Engineering / Support Desk Hard Exclusion
  const NON_ENG_RE =
    /\b(customer service|customer support|service desk|help ?desk|call center|voice process|telecaller|business development|sales representative|sales intern|software sales|inside sales|account executive|customer success|solutions architect|field engineer|bdr|sdr|data annotation contributor|office assistant|executive assistant|admin assistant|campus ambassador|outreach intern|operations intern|digital marketing|content writer|social media|video editor|graphic designer|data entry|hr intern|offensive security|red team|penetration tester|seeking work|for hire)\b/i;
  if (NON_ENG_RE.test(titleLower) && !NON_ENG_RE.test(role.roleName)) {
    return {
      eligible: false,
      reason: `Rejected: non-engineering support/sales title "${job.title}".`,
      freshness,
    };
  }
  if (
    /\bsupport engineer\b/i.test(titleLower) &&
    !/\bsupport\b/i.test(role.roleName) &&
    /\b(amer|emea|weekends|timezone|ticketing|zendesk|tier [12])\b/i.test(`${job.title} ${job.location} ${job.jdSummary}`)
  ) {
    return {
      eligible: false,
      reason: `Rejected: regional support-shift title "${job.title}" excluded for developer/AI role.`,
      freshness,
    };
  }

  // 0b. Strict India & India-Eligible Remote Geo Gate
  const prefLoc = (role.locationPref || "Any / Remote").toLowerCase();
  const wantsEurope = /\b(germany|berlin|munich|bonn|europe|eea|eu\b)\b/i.test(prefLoc);
  const wantsUs = /\b(us|usa|united states|california|new york|san francisco)\b/i.test(prefLoc);
  const jobLocLower = (job.location || "").toLowerCase();
  const locContext = `${job.title} ${job.location}`.toLowerCase();
  // Judge country eligibility ONLY by explicit location fields/title (never let a JD blurb like "global company" override "US Only"!)
  const hasIndiaOrGlobal = /\b(india|worldwide|anywhere|apac|noida|delhi|gurgaon|gurugram|bangalore|bengaluru|hyderabad|pune|mumbai|chennai|remote india|pan india|online)\b/i.test(
    locContext
  );

  if (
    !wantsEurope &&
    (/\(\s*[mwdxf]\s*\/\s*[mwdxf]\s*\/\s*[mwdxf]\s*\)/i.test(job.title) ||
      /\beea based\b|\bhomeoffice\b/i.test(locContext) ||
      (/\b(germany|munich|berlin|bonn|hamburg|frankfurt|zurich|amsterdam|netherlands|belgrade|london|paris|madrid|barcelona|spain|poland|warsaw|dublin|ireland|europe|uk only|remote uk|united kingdom|eu only|uk|emea)\b/i.test(
        jobLocLower
      ) &&
        !hasIndiaOrGlobal))
  ) {
    return {
      eligible: false,
      reason: `Rejected: EU/EEA region-specific listing "${job.title}" (${job.location}).`,
      freshness,
    };
  }
  if (
    !wantsUs &&
    (/\b(us citizen|security clearance|ts\/sci|only in the us|must reside in the us|us only|work authorized in the u\.?s|us remote|north america)\b/i.test(
      locContext + " " + job.jdSummary.slice(0, 350).toLowerCase()
    ) ||
      (/\b(san francisco|new york|nyc|sf|ny|sea|seattle|austin|boston|chicago|united states|usa|us|u\.s\.|remote - us|remote, us|remote canada|canada|toronto|vancouver|montreal|north america|remote - brazil|brazil|mexico|latam|amer|americas|tokyo|japan|australia)\b/i.test(
        jobLocLower
      ) &&
        !hasIndiaOrGlobal))
  ) {
    return {
      eligible: false,
      reason: `Rejected: non-India country-locked listing "${job.title}" (${job.location}).`,
      freshness,
    };
  }

  // 1. Opportunity Type & Seniority / Mandatory >=2 Years Exp Hard Gate
  if (roleType === "internship" && job.opportunityType === "fulltime") {
    return {
      eligible: false,
      reason: `Rejected: role targets internships only, but listing is Full-Time.`,
      freshness,
    };
  }
  if (roleType === "fulltime" && job.opportunityType === "internship") {
    return {
      eligible: false,
      reason: `Rejected: role targets Full-Time only, but listing is an Internship.`,
      freshness,
    };
  }
  const rolePrefExp = (role.preferredExperience || "0-2 yrs").toLowerCase();
  const isFresherRole =
    /fresher|0-1|0-2|intern|trainee/i.test(rolePrefExp) || roleType === "internship" || roleType === "both";
  const SENIOR_TITLE_RE = /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect|intermediate|mid[- ]?level|sde[- ]?[23]|ii|iii)\b/i;
  if (isFresherRole && SENIOR_TITLE_RE.test(titleLower) && !SENIOR_TITLE_RE.test(role.roleName)) {
    return {
      eligible: false,
      reason: `Rejected: senior/staff title "${job.title}" excluded for intern/fresher target.`,
      freshness,
    };
  }
  const expYearMatch =
    jobHay.match(/\b([2-9]|\d{2,})\+?\s*(?:to\s*\d+\s*)?(?:years?|yrs?|yoe)\b(?:\s+of\s+(?:relevant\s+|industry\s+|software\s+|hands[- ]on\s+|professional\s+)?experience)?/i) ||
    jobHay.match(/\b(?:min(?:imum)?|at\s+least)\s+([2-9]|\d{2,})\+?\s*(?:years?|yrs?)\b/i);
  if (isFresherRole && expYearMatch && Number(expYearMatch[1]) >= 2) {
    return {
      eligible: false,
      reason: `Rejected: requires ${expYearMatch[1]}+ years mandatory experience (max <2 yrs for intern/fresher).`,
      freshness,
    };
  }

  // 2. Graduation Year Hard Gate
  if (profile?.verifiedByUser && profile.education.length > 0) {
    const gradReq = jobHay.match(/\b(202[4-9])\s*(?:batch|graduates?|pass\s*out|class)\b/i);
    const eduText = profile.education.join(" ");
    const candidateYears = Array.from(eduText.matchAll(/\b(202[4-9])\b/g)).map((m) => m[1]);
    if (gradReq && candidateYears.length > 0 && !candidateYears.includes(gradReq[1])) {
      return {
        eligible: false,
        reason: `Rejected: listing explicitly requires ${gradReq[1]} batch vs candidate education (${candidateYears.join(", ")}).`,
        freshness,
      };
    }
  }

  // 3. Role-Family + JD Stack Gate
  const cleanedSkills = cleanAtomicSkills([
    ...(role.requiredSkills || role.keywords || []),
    ...(profile?.verifiedByUser ? profile.skills : []),
  ]);
  const familyFit = checkRoleFamilyFit(job, role, cleanedSkills);
  if (!familyFit.ok) {
    return { eligible: false, reason: familyFit.reason, freshness };
  }

  return { eligible: true, reason: "Passed eligibility checks", freshness };
}

/**
 * Evaluates a candidate job against all active roles using the weighted 6-factor formula:
 * Score = Skills(35%) + Role(25%) + Experience(15%) + Education(10%) + Location(5%) + Projects(10%)
 */
export function evaluateJobAgainstRoles(
  job: MatchCandidateJob,
  roles: RoleResumeRecord[],
  maxAgeDays = 30
): {
  roleProfile: RoleResumeRecord | null;
  matchScore: number;
  breakdown: MatchBreakdown;
} {
  const active = roles.filter((r) => r.enabled);
  const pool = active.length > 0 ? active : roles;
  if (pool.length === 0) {
    return {
      roleProfile: null,
      matchScore: 0,
      breakdown: {
        skillsScore: 0,
        roleScore: 0,
        experienceScore: 0,
        educationScore: 0,
        locationScore: 0,
        projectsScore: 0,
        weightedTotal: 0,
        tier: "Reject",
        eligible: false,
        eligibilityReason: "No active target roles configured.",
      },
    };
  }

  const jobText = `${job.title} ${job.jdSummary} ${(job.jdRawText || "").slice(0, 2000)} ${job.techStack.join(" ")}`.toLowerCase();
  const canonicalJobSkills = new Set(job.techStack.map(canonicalSkill));
  for (const aliasKey of Object.keys(SKILL_ALIASES)) {
    if (jobText.includes(aliasKey)) {
      canonicalJobSkills.add(SKILL_ALIASES[aliasKey]);
    }
  }
  const jobTitleTokens = tokenSet(job.title);

  let bestRole: RoleResumeRecord | null = null;
  let bestBreakdown: MatchBreakdown | null = null;

  for (const role of pool) {
    const profile = role.parsedProfile;
    const eligibility = checkEligibilityHardGate(job, role, profile, maxAgeDays);
    if (!eligibility.eligible) {
      if (!bestBreakdown) {
        bestBreakdown = {
          skillsScore: 0,
          roleScore: 0,
          experienceScore: 0,
          educationScore: 0,
          locationScore: 0,
          projectsScore: 0,
          weightedTotal: 0,
          tier: "Reject",
          eligible: false,
          eligibilityReason: eligibility.reason,
          freshnessBucket: eligibility.freshness.bucket,
          freshnessDays: eligibility.freshness.ageDays,
        };
      }
      continue;
    }

    // 1. Skills Match (35%) — uses clean atomic skills (fixes section-header concatenation)
    const uniqueSkills = cleanAtomicSkills([
      ...(role.requiredSkills || role.keywords || []),
      ...(profile?.verifiedByUser ? profile.skills : []),
    ]);
    let skillHits = 0;
    for (const sk of uniqueSkills) {
      if (canonicalJobSkills.has(sk) || jobText.includes(sk)) {
        skillHits += 1;
      }
    }
    const isCompactListing = (job.jdSummary || "").length < 280;
    const skillsDenom = isCompactListing
      ? Math.max(1, Math.min(uniqueSkills.length, 3))
      : Math.max(2, Math.min(uniqueSkills.length, 6));
    const skillsScore = Math.min(100, Math.round((skillHits / skillsDenom) * 100));

    // 2. Role Match (25%)
    const roleTokens = tokenSet(role.roleName);
    let titleHits = 0;
    for (const tok of roleTokens) {
      if (jobTitleTokens.has(tok) || jobText.includes(tok)) {
        titleHits += 1;
      }
    }
    const roleScore =
      roleTokens.size > 0 ? Math.min(100, Math.round((titleHits / roleTokens.size) * 100)) : 50;

    // 3. Experience Match (15%) — prioritize intern/trainee/fresher explicitly
    const isExplicitInternOrFresher =
      job.opportunityType === "internship" ||
      /\b(intern|internship|trainee|apprentice|fresher|new grad|entry level)\b/i.test(job.title);
    const roleMatchesType =
      (role.opportunityType || "both") === "both" ||
      (isExplicitInternOrFresher && role.opportunityType === "internship") ||
      (!isExplicitInternOrFresher && role.opportunityType === "fulltime");
    const experienceScore = isExplicitInternOrFresher
      ? 100
      : roleMatchesType
        ? 85
        : 40;

    // 4. Education Eligibility (10%)
    const needsCs = /\b(b\.?tech|computer science|cs|engineering|bca|mca)\b/i.test(jobText);
    const hasEdu = (profile?.education || []).length > 0;
    const educationScore = needsCs ? (hasEdu ? 95 : 70) : 85;

    // 5. Location & Work Mode Preference (5%)
    const prefLoc = (role.locationPref || "Any / Remote").toLowerCase();
    const jobLoc = job.location.toLowerCase();
    const prefWorkMode = role.workMode || "any";
    let locationScore = 70;
    if (prefLoc.includes("any") || prefWorkMode === "any") {
      locationScore = 90;
    } else if (
      (prefWorkMode === "remote" && (jobLoc.includes("remote") || job.workMode === "remote")) ||
      (jobLoc && prefLoc.split(/[\/,]/).some((part) => part.trim() && jobLoc.includes(part.trim())))
    ) {
      locationScore = 100;
    } else if (jobLoc.includes("remote")) {
      locationScore = 85;
    } else {
      locationScore = 40;
    }

    // 6. Resume Project Relevance (10%)
    let projectHits = 0;
    const projects = profile?.projects || [];
    for (const p of projects) {
      const pHay = `${p.name} ${p.summary} ${(p.tech || []).join(" ")}`.toLowerCase();
      if (uniqueSkills.some((sk) => pHay.includes(sk) && jobText.includes(sk))) {
        projectHits += 1;
      }
    }
    const projectsScore =
      projects.length > 0
        ? Math.min(100, 40 + projectHits * 30)
        : skillHits > 0
          ? 65
          : 30;

    const weightedTotal = Math.round(
      skillsScore * 0.35 +
        roleScore * 0.25 +
        experienceScore * 0.15 +
        educationScore * 0.1 +
        locationScore * 0.05 +
        projectsScore * 0.1
    );

    const tier: MatchBreakdown["tier"] =
      weightedTotal >= 85
        ? "Excellent Match"
        : weightedTotal >= 70
          ? "Good Match"
          : weightedTotal >= 55
            ? "Review Required"
            : "Reject";

    const minThreshold = 60;
    const candidate: MatchBreakdown = {
      skillsScore,
      roleScore,
      experienceScore,
      educationScore,
      locationScore,
      projectsScore,
      weightedTotal,
      tier,
      eligible: weightedTotal >= minThreshold,
      eligibilityReason:
        weightedTotal >= minThreshold
          ? `Weighted ${weightedTotal}% (${tier} · ${eligibility.freshness.reason})`
          : `Rejected: weighted match ${weightedTotal}% below ${minThreshold}% threshold`,
      freshnessBucket: eligibility.freshness.bucket,
      freshnessDays: eligibility.freshness.ageDays,
    };

    if (!bestBreakdown || candidate.weightedTotal > bestBreakdown.weightedTotal) {
      bestBreakdown = candidate;
      bestRole = weightedTotal >= minThreshold ? role : null;
    }
  }

  return {
    roleProfile: bestBreakdown?.eligible ? bestRole : null,
    matchScore: bestBreakdown?.weightedTotal ?? 0,
    breakdown: bestBreakdown || {
      skillsScore: 0,
      roleScore: 0,
      experienceScore: 0,
      educationScore: 0,
      locationScore: 0,
      projectsScore: 0,
      weightedTotal: 0,
      tier: "Reject",
      eligible: false,
      eligibilityReason: "No matching active role passed threshold (>= 60%).",
      freshnessBucket: "unknown_date",
      freshnessDays: null,
    },
  };
}
