import type {
  AnswerMemoryRecord,
  ProfileRecord,
  ResumeRecord,
  ScheduleRecord,
} from "./types.js";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+.#]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

const BLOCKED_SENIOR_PATTERN =
  /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|vice\s+president|head\s+of|architect|chief|iii|iv|tier\s*iii)\b/i;

const NON_TECH_NOISE_PATTERN =
  /\b(business\s+development|sales\s+executive|field\s+sales|telecaller|telesales|bpo|customer\s+support|customer\s+service|human\s+resources|hr\s+intern|recruitment|talent\s+acquisition|digital\s+marketing|social\s+media|content\s+writ|graphic\s+design|video\s+edit|accounting|finance\s+intern|operations\s+executive|data\s+entry|campus\s+ambassador)\b/i;

const STOP_ROLE_WORDS = new Set([
  "intern",
  "internship",
  "developer",
  "engineer",
  "engineering",
  "associate",
  "trainee",
  "fresher",
  "junior",
  "jr",
  "remote",
  "india",
]);

export function checkJobRelevance(params: {
  title: string;
  description: string;
  roleKeywords: string[];
  resumes: ResumeRecord[];
}): { relevant: boolean; reason?: string } {
  const titleLower = params.title.toLowerCase().trim();
  const wantedText = [
    ...params.roleKeywords,
    ...params.resumes.map((r) => r.roleLabel),
    ...params.resumes.flatMap((r) => r.keywords),
  ]
    .join(" ")
    .toLowerCase();

  if (BLOCKED_SENIOR_PATTERN.test(titleLower) && !/senior/i.test(wantedText)) {
    return { relevant: false, reason: "senior_or_lead_role" };
  }

  if (
    NON_TECH_NOISE_PATTERN.test(titleLower) &&
    !NON_TECH_NOISE_PATTERN.test(wantedText)
  ) {
    return { relevant: false, reason: "non_target_domain" };
  }

  const meaningfulRoleTokens = new Set<string>();
  for (const rk of params.roleKeywords) {
    for (const w of tokenize(rk)) {
      if (!STOP_ROLE_WORDS.has(w)) meaningfulRoleTokens.add(w);
    }
  }
  for (const r of params.resumes) {
    for (const w of tokenize(r.roleLabel)) {
      if (!STOP_ROLE_WORDS.has(w)) meaningfulRoleTokens.add(w);
    }
  }

  if (meaningfulRoleTokens.size === 0) {
    return { relevant: true };
  }

  const combined = `${titleLower} ${params.description.toLowerCase().slice(0, 1200)}`;
  let tokenMatch = false;
  for (const tok of meaningfulRoleTokens) {
    if (titleLower.includes(tok) || combined.includes(tok)) {
      tokenMatch = true;
      break;
    }
  }

  // Fallback check: match against resume keywords inside title/description
  if (!tokenMatch) {
    const resumeKws = params.resumes.flatMap((r) => r.keywords).map((k) => k.toLowerCase().trim());
    let kwHits = 0;
    for (const kw of resumeKws) {
      if (kw && combined.includes(kw)) kwHits++;
    }
    if (kwHits >= 2) tokenMatch = true;
  }

  return tokenMatch ? { relevant: true } : { relevant: false, reason: "role_mismatch" };
}

export function scoreJobAndSelectResume(params: {
  title: string;
  description: string;
  location: string;
  profile: ProfileRecord | null;
  resumes: ResumeRecord[];
  schedule?: ScheduleRecord | null;
}): {
  matchScore: number;
  matchedResume: ResumeRecord | null;
  isRelevant: boolean;
  rejectReason?: string;
} {
  const jobText = `${params.title} ${params.description}`.toLowerCase();
  const titleLower = params.title.toLowerCase();

  let bestResume: ResumeRecord | null =
    params.resumes.find((r) => r.isDefault) || params.resumes[0] || null;
  let bestResumeHits = -1;

  for (const r of params.resumes) {
    let hits = 0;
    const roleWords = tokenize(r.roleLabel);
    for (const rw of roleWords) {
      if (titleLower.includes(rw)) hits += 3;
      else if (jobText.includes(rw)) hits += 1;
    }
    for (const kw of r.keywords) {
      const k = kw.toLowerCase().trim();
      if (k && jobText.includes(k)) hits += 2;
    }
    if (hits > bestResumeHits) {
      bestResumeHits = hits;
      bestResume = r;
    }
  }

  const roleKeywords = params.schedule?.roleKeywords || [];
  const rel = checkJobRelevance({
    title: params.title,
    description: params.description,
    roleKeywords,
    resumes: params.resumes,
  });

  let score = 20;

  // Role keyword alignment (max +35)
  if (roleKeywords.length > 0) {
    const matchedExact = roleKeywords.some((rk) =>
      titleLower.includes(rk.toLowerCase()) || jobText.includes(rk.toLowerCase())
    );
    const meaningfulMatches = roleKeywords.filter((rk) =>
      tokenize(rk)
        .filter((w) => !STOP_ROLE_WORDS.has(w))
        .some((w) => titleLower.includes(w))
    ).length;

    if (matchedExact) score += 35;
    else if (meaningfulMatches > 0) score += 28;
  } else if (bestResumeHits > 0) {
    score += 25;
  }

  // Skills overlap (max +30)
  const skills = new Set([
    ...(params.profile?.skills || []),
    ...(bestResume?.keywords || []),
  ]);
  if (skills.size > 0) {
    let skillHits = 0;
    for (const s of skills) {
      const clean = s.toLowerCase().trim();
      if (clean && jobText.includes(clean)) skillHits++;
    }
    score += Math.min(30, skillHits * 6);
  }

  // Location alignment (max +15)
  const locLower = params.location.toLowerCase();
  const prefLocs = params.schedule?.locations || [];
  if (
    prefLocs.length === 0 ||
    locLower.includes("remote") ||
    prefLocs.some((l) => locLower.includes(l.toLowerCase()))
  ) {
    score += 15;
  }

  const clampedScore = Math.max(0, Math.min(100, score));
  return {
    matchScore: clampedScore,
    matchedResume: bestResume,
    isRelevant: rel.relevant && clampedScore >= 45,
    rejectReason: rel.reason,
  };
}

export interface FormFieldInput {
  key: string;
  label: string;
  type: "text" | "number" | "select" | "radio" | "checkbox";
  options?: string[];
  required?: boolean;
}

export function mapFormFieldsFromVerifiedData(params: {
  fields: FormFieldInput[];
  profile: ProfileRecord | null;
  answers: AnswerMemoryRecord[];
}): {
  filled: Record<string, string>;
  missing: string[];
} {
  const filled: Record<string, string> = {};
  const missing: string[] = [];
  const p = params.profile;

  for (const field of params.fields) {
    const labelLower = field.label.toLowerCase().trim();
    let matched: string | null = null;

    // 1. Check user-verified Answer Memory first (exact/substring pattern match)
    for (const mem of params.answers) {
      const pat = mem.questionPattern.toLowerCase().trim();
      if (pat && (labelLower.includes(pat) || pat.includes(labelLower))) {
        matched = mem.answerValue;
        break;
      }
    }

    // 2. Deterministic verified Profile mapping (never invents data)
    if (!matched && p) {
      if (/first\s*name/i.test(field.label) && p.fullName) {
        matched = p.fullName.split(/\s+/)[0] || p.fullName;
      } else if (/last\s*name/i.test(field.label) && p.fullName) {
        const parts = p.fullName.split(/\s+/);
        matched = parts.length > 1 ? parts.slice(1).join(" ") : parts[0];
      } else if (/full\s*name|^name$/i.test(field.label) && p.fullName) {
        matched = p.fullName;
      } else if (/e-?mail/i.test(field.label) && p.email) {
        matched = p.email;
      } else if (/phone|mobile|contact/i.test(field.label) && p.phone) {
        matched = p.phone;
      } else if (/city|current\s*location|location/i.test(field.label) && p.currentCity) {
        matched = p.currentCity;
      } else if (/linkedin/i.test(field.label) && p.linkedinUrl) {
        matched = p.linkedinUrl;
      } else if (/github/i.test(field.label) && p.githubUrl) {
        matched = p.githubUrl;
      } else if (/portfolio|website/i.test(field.label) && p.portfolioUrl) {
        matched = p.portfolioUrl;
      } else if (/college|university|school|institute/i.test(field.label) && p.college) {
        matched = p.college;
      } else if (/course\s*duration|duration/i.test(field.label) && p.degree) {
        if (/b\.?tech|b\.?e\b|bachelor.*(tech|eng)/i.test(p.degree)) matched = "4 Years";
        else if (/b\.?c\.?a|b\.?sc|b\.?com|b\.?a\b/i.test(p.degree)) matched = "3 Years";
        else if (/m\.?tech|m\.?c\.?a|m\.?sc|mba/i.test(p.degree)) matched = "2 Years";
      } else if (/specialization|branch|major|discipline|stream/i.test(field.label) && p.branch) {
        matched = p.branch;
      } else if (/degree|qualification|\bcourse\b/i.test(field.label) && p.degree) {
        matched = p.degree;
      } else if (/graduat|passing\s*year|passout\s*year|batch/i.test(field.label) && p.graduationYear) {
        matched = String(p.graduationYear);
      } else if (/cgpa|gpa|percentage|marks/i.test(field.label) && p.cgpa) {
        matched = p.cgpa;
      } else if (/skills?/i.test(field.label) && p.skills.length > 0) {
        matched = p.skills.slice(0, 6).join(", ");
      } else if (/notice\s*period/i.test(field.label)) {
        matched = String(p.noticePeriodDays);
      } else if (/years?.*experience|experience.*years?/i.test(field.label)) {
        matched = String(p.experienceYears);
      }
    }

    if (matched !== null && matched !== "") {
      filled[field.key] = matched;
    } else if (field.required !== false) {
      missing.push(field.label);
    }
  }

  return { filled, missing };
}
