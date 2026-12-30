import type { OpportunityType, ParsedProfileRecord, RoleResumeRecord, WorkMode } from "./store.js";

export interface MatchCandidateJob {
  title: string;
  jdSummary: string;
  techStack: string[];
  location: string;
  opportunityType: "internship" | "fulltime";
  workMode?: WorkMode;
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

function checkEligibilityHardGate(
  job: MatchCandidateJob,
  role: RoleResumeRecord,
  profile: ParsedProfileRecord | null | undefined
): { eligible: boolean; reason: string } {
  const jobHay = `${job.title} ${job.jdSummary}`.toLowerCase();
  const titleLower = job.title.toLowerCase();
  const roleType: OpportunityType = role.opportunityType || "both";

  // 0. Non-Engineering / Support Desk Hard Exclusion (unless user explicitly created a support/sales role)
  const NON_ENG_RE =
    /\b(customer service|customer support|service desk|help ?desk|call center|voice process|telecaller|business development|sales representative|account executive|customer success|solutions architect|field engineer|bdr|sdr|data annotation contributor)\b/i;
  if (NON_ENG_RE.test(titleLower) && !NON_ENG_RE.test(role.roleName)) {
    return {
      eligible: false,
      reason: `Rejected: non-engineering support/sales title "${job.title}".`,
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
    };
  }

  // 0b. Geo-Restricted / Region-Locked Onsite Exclusion (e.g. Germany m/w/d, EEA-only, US-only clearance)
  const prefLoc = (role.locationPref || "Any / Remote").toLowerCase();
  const wantsEurope = /\b(germany|berlin|munich|bonn|europe|eea|eu\b)\b/i.test(prefLoc);
  const jobLocLower = (job.location || "").toLowerCase();
  if (
    !wantsEurope &&
    (/\(\s*[mwdxf]\s*\/\s*[mwdxf]\s*\/\s*[mwdxf]\s*\)/i.test(job.title) ||
      /\beea based\b|\bhomeoffice\b/i.test(`${job.title} ${job.location}`) ||
      (/\b(germany|munich|berlin|bonn|hamburg|frankfurt|zurich|amsterdam)\b/i.test(jobLocLower) &&
        !/\b(remote|worldwide|anywhere|global|india)\b/i.test(jobLocLower)))
  ) {
    return {
      eligible: false,
      reason: `Rejected: EU/EEA region-specific listing "${job.title}" (${job.location}).`,
    };
  }
  if (
    /\b(us citizen|security clearance|ts\/sci|only in the us|must reside in the us)\b/i.test(jobHay) &&
    !/\b(us|usa|united states)\b/i.test(prefLoc)
  ) {
    return {
      eligible: false,
      reason: `Rejected: US work-authorization restricted listing.`,
    };
  }

  // 1. Opportunity Type & Seniority Hard Gate
  if (roleType === "internship" && job.opportunityType === "fulltime") {
    return {
      eligible: false,
      reason: `Rejected: role targets internships only, but listing is Full-Time.`,
    };
  }
  if (roleType === "fulltime" && job.opportunityType === "internship") {
    return {
      eligible: false,
      reason: `Rejected: role targets Full-Time only, but listing is an Internship.`,
    };
  }
  const rolePrefExp = (role.preferredExperience || "0-2 yrs").toLowerCase();
  const isFresherRole = /fresher|0-1|0-2|intern/i.test(rolePrefExp) || roleType === "internship";
  const SENIOR_TITLE_RE = /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect)\b/i;
  if (isFresherRole && SENIOR_TITLE_RE.test(titleLower) && !SENIOR_TITLE_RE.test(role.roleName)) {
    return {
      eligible: false,
      reason: `Rejected: senior/staff title "${job.title}" excluded for ${role.preferredExperience || "fresher/intern"} role.`,
    };
  }
  const expYearMatch = jobHay.match(/\b(\d+)\+?\s*(?:to\s*\d+\s*)?years?\s+(?:of\s+)?experience\b/i);
  if (isFresherRole && expYearMatch && Number(expYearMatch[1]) >= 3) {
    return {
      eligible: false,
      reason: `Rejected: requires ${expYearMatch[1]}+ years experience vs candidate profile (${role.preferredExperience}).`,
    };
  }

  // 2. Graduation Year Hard Gate (when explicit year requirement conflicts with verified education)
  if (profile?.verifiedByUser && profile.education.length > 0) {
    const gradReq = jobHay.match(/\b(202[4-9])\s*(?:batch|graduates?|pass\s*out|class)\b/i);
    const eduText = profile.education.join(" ");
    const candidateYears = Array.from(eduText.matchAll(/\b(202[4-9])\b/g)).map((m) => m[1]);
    if (gradReq && candidateYears.length > 0 && !candidateYears.includes(gradReq[1])) {
      return {
        eligible: false,
        reason: `Rejected: listing explicitly requires ${gradReq[1]} batch vs candidate education (${candidateYears.join(", ")}).`,
      };
    }
  }

  return { eligible: true, reason: "Passed eligibility checks" };
}

/**
 * Evaluates a candidate job against all active roles using the weighted 6-factor formula:
 * Score = Skills(35%) + Role(25%) + Experience(15%) + Education(10%) + Location(5%) + Projects(10%)
 */
export function evaluateJobAgainstRoles(
  job: MatchCandidateJob,
  roles: RoleResumeRecord[]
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

  const jobText = `${job.title} ${job.jdSummary} ${job.techStack.join(" ")}`.toLowerCase();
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
    const eligibility = checkEligibilityHardGate(job, role, profile);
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
        };
      }
      continue;
    }

    // 1. Skills Match (35%) — combines role requiredSkills + verified parsed skills
    const roleSkills = [
      ...(role.requiredSkills || role.keywords || []),
      ...(profile?.verifiedByUser ? profile.skills : []),
    ]
      .map(canonicalSkill)
      .filter(Boolean);
    const uniqueSkills = Array.from(new Set(roleSkills));
    let skillHits = 0;
    for (const sk of uniqueSkills) {
      if (canonicalJobSkills.has(sk) || jobText.includes(sk)) {
        skillHits += 1;
      }
    }
    const skillsDenom = Math.max(2, Math.min(uniqueSkills.length, 6));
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

    // 3. Experience Match (15%)
    const wantsIntern = job.opportunityType === "internship" || /intern/i.test(job.title);
    const roleMatchesType =
      (role.opportunityType || "both") === "both" ||
      (wantsIntern && role.opportunityType === "internship") ||
      (!wantsIntern && role.opportunityType === "fulltime");
    const experienceScore = roleMatchesType ? 90 : 40;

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

    const candidate: MatchBreakdown = {
      skillsScore,
      roleScore,
      experienceScore,
      educationScore,
      locationScore,
      projectsScore,
      weightedTotal,
      tier,
      eligible: weightedTotal >= 55,
      eligibilityReason:
        weightedTotal >= 55
          ? `Weighted ${weightedTotal}% (${tier})`
          : `Rejected: weighted match ${weightedTotal}% below 55% threshold`,
    };

    if (!bestBreakdown || candidate.weightedTotal > bestBreakdown.weightedTotal) {
      bestBreakdown = candidate;
      bestRole = weightedTotal >= 55 ? role : null;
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
      eligibilityReason: "No matching active role passed threshold (>= 55%).",
    },
  };
}
