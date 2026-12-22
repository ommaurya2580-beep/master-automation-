import type { OpportunityRecord } from "./types.js";

export interface CandidateSnapshotRecord {
  id: string;
  userId: string;
  roleId: string;
  roleName: string;
  resumeId: string | null;
  resumeLabel: string;
  skills: string[];
  projects: string[];
  experienceYears: number;
  graduationYear: number | null;
  locations: string[];
  syncedAt: string;
}

export interface OpportunityMatchRecord {
  id: string;
  opportunityId: string;
  userId: string;
  roleId: string;
  resumeId: string | null;
  matchScore: number;
  skillsScore: number;
  projectsScore: number;
  experienceScore: number;
  educationScore: number;
  locationScore: number;
  eligibilityStatus: "ELIGIBLE" | "EXCLUDED_NON_TECH" | "EXCLUDED_SENIOR" | "BELOW_THRESHOLD";
  matchReason: string;
  evaluatedAt: string;
}

const NON_TECH_TITLE_RE =
  /\b(sales|business development|bdr|sdr|telecaller|telecalling|customer support|voice process|marketing executive|hr generalist|account executive)\b/i;

const SENIOR_TITLE_RE =
  /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect)\b/i;

const YEARS_REQUIRED_RE = /(\d+)\s*\+?\s*(?:years|yrs)\s*(?:of)?\s*experience/i;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+.#]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

export function classifyAndScoreOpportunity(
  opp: OpportunityRecord,
  snapshots: CandidateSnapshotRecord[],
  minScore = 50
): {
  bestSnapshot: CandidateSnapshotRecord | null;
  skillsScore: number;
  projectsScore: number;
  experienceScore: number;
  educationScore: number;
  locationScore: number;
  matchScore: number;
  eligibilityStatus: OpportunityMatchRecord["eligibilityStatus"];
  matchReason: string;
} {
  if (snapshots.length === 0) {
    return {
      bestSnapshot: null,
      skillsScore: 0,
      projectsScore: 0,
      experienceScore: 0,
      educationScore: 0,
      locationScore: 0,
      matchScore: 0,
      eligibilityStatus: "BELOW_THRESHOLD",
      matchReason: "No candidate role snapshot configured",
    };
  }

  const title = opp.title || "";
  const body = `${title} ${opp.description || ""} ${(opp.requiredSkills || []).join(" ")}`.toLowerCase();

  // Hard Gate 1: Reject non-technical roles cleanly
  if (NON_TECH_TITLE_RE.test(title)) {
    return {
      bestSnapshot: snapshots[0],
      skillsScore: 0,
      projectsScore: 0,
      experienceScore: 0,
      educationScore: 0,
      locationScore: 0,
      matchScore: 0,
      eligibilityStatus: "EXCLUDED_NON_TECH",
      matchReason: `Excluded non-technical role title: "${title}"`,
    };
  }

  // Hard Gate 2: Check senior/multi-year gate against candidate experience
  const maxCandExp = Math.max(...snapshots.map((s) => s.experienceYears || 0));
  const yearsMatch = body.match(YEARS_REQUIRED_RE);
  const reqYears = yearsMatch ? Number(yearsMatch[1]) : 0;
  if (
    (SENIOR_TITLE_RE.test(title) && maxCandExp < 3) ||
    (reqYears >= 3 && maxCandExp < reqYears)
  ) {
    return {
      bestSnapshot: snapshots[0],
      skillsScore: 0,
      projectsScore: 0,
      experienceScore: 0,
      educationScore: 0,
      locationScore: 0,
      matchScore: 0,
      eligibilityStatus: "EXCLUDED_SENIOR",
      matchReason: `Excluded senior requirement (${reqYears >= 3 ? `${reqYears}+ yrs` : title}) for ${maxCandExp} yr candidate`,
    };
  }

  let bestResult: {
    snap: CandidateSnapshotRecord;
    skillsScore: number;
    projectsScore: number;
    experienceScore: number;
    educationScore: number;
    locationScore: number;
    total: number;
    matchedSkills: string[];
  } | null = null;

  for (const snap of snapshots) {
    // 1. Skills (max 40)
    const matchedSkills = snap.skills.filter((sk) => {
      const clean = sk.trim().toLowerCase();
      return clean && body.includes(clean);
    });
    const roleWords = tokenize(snap.roleName);
    const titleWords = title.toLowerCase();
    const roleHits = roleWords.filter((rw) => titleWords.includes(rw)).length;
    const skillsScore = Math.min(40, matchedSkills.length * 8 + roleHits * 6);

    // 2. Projects relevance (max 25)
    let projHits = 0;
    for (const p of snap.projects) {
      const pWords = tokenize(p).filter((w) => w.length > 2);
      if (pWords.some((pw) => body.includes(pw))) projHits++;
    }
    const projectsScore = Math.min(25, projHits * 10 + (roleHits > 0 ? 5 : 0));

    // 3. Experience fit (max 20)
    const isInternOrFresher =
      opp.opportunityType === "INTERNSHIP" ||
      opp.opportunityType === "FRESHER" ||
      /\b(intern|fresher|trainee|graduate|junior|entry)\b/i.test(title);
    const experienceScore = isInternOrFresher
      ? snap.experienceYears <= 2
        ? 20
        : 14
      : snap.experienceYears >= reqYears
      ? 16
      : 8;

    // 4. Education eligibility (max 10)
    let educationScore = 10;
    if (snap.graduationYear) {
      const gradMatch = body.match(/\b(202[4-9])\b/);
      if (gradMatch && Number(gradMatch[1]) !== snap.graduationYear) {
        educationScore = 4;
      }
    }

    // 5. Location match (max 5)
    const oppLoc = (opp.location || "").toLowerCase();
    const locOk =
      snap.locations.length === 0 ||
      oppLoc.includes("remote") ||
      oppLoc.includes("india") ||
      snap.locations.some((l) => oppLoc.includes(l.toLowerCase()));
    const locationScore = locOk ? 5 : 1;

    const total = Math.min(
      100,
      skillsScore + projectsScore + experienceScore + educationScore + locationScore
    );

    if (!bestResult || total > bestResult.total) {
      bestResult = {
        snap,
        skillsScore,
        projectsScore,
        experienceScore,
        educationScore,
        locationScore,
        total,
        matchedSkills,
      };
    }
  }

  const best = bestResult!;
  const eligibilityStatus: OpportunityMatchRecord["eligibilityStatus"] =
    best.total >= minScore ? "ELIGIBLE" : "BELOW_THRESHOLD";

  const reasonParts = [
    `Role "${best.snap.roleName}" (${best.snap.resumeLabel || "default"})`,
    best.matchedSkills.length > 0
      ? `Skills matched: ${best.matchedSkills.slice(0, 5).join(", ")}`
      : "No direct skill keyword overlap",
  ];
  if (opp.isExploratoryStartup) reasonParts.push("Exploratory Startup Enquiry");

  return {
    bestSnapshot: best.snap,
    skillsScore: best.skillsScore,
    projectsScore: best.projectsScore,
    experienceScore: best.experienceScore,
    educationScore: best.educationScore,
    locationScore: best.locationScore,
    matchScore: best.total,
    eligibilityStatus,
    matchReason: reasonParts.join(" · "),
  };
}
