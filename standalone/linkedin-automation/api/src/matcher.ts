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

  let score = 20;

  // Role keyword alignment (max +35)
  const roleKeywords = params.schedule?.roleKeywords || [];
  if (roleKeywords.length > 0) {
    const matchedRole = roleKeywords.some((rk) =>
      titleLower.includes(rk.toLowerCase()) || jobText.includes(rk.toLowerCase())
    );
    if (matchedRole) score += 35;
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

  return {
    matchScore: Math.max(0, Math.min(100, score)),
    matchedResume: bestResume,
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
      } else if (/city|location/i.test(field.label) && p.currentCity) {
        matched = p.currentCity;
      } else if (/linkedin/i.test(field.label) && p.linkedinUrl) {
        matched = p.linkedinUrl;
      } else if (/github/i.test(field.label) && p.githubUrl) {
        matched = p.githubUrl;
      } else if (/portfolio|website/i.test(field.label) && p.portfolioUrl) {
        matched = p.portfolioUrl;
      } else if (/college|university|school/i.test(field.label) && p.college) {
        matched = p.college;
      } else if (/degree/i.test(field.label) && p.degree) {
        matched = p.degree;
      } else if (/branch|major|discipline/i.test(field.label) && p.branch) {
        matched = p.branch;
      } else if (/graduation|passing\s*year/i.test(field.label) && p.graduationYear) {
        matched = String(p.graduationYear);
      } else if (/cgpa|gpa|percentage/i.test(field.label) && p.cgpa) {
        matched = p.cgpa;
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
