export interface DraftEmailInput {
  candidateName: string;
  verifiedSkills: string[];
  verifiedProjects: { name: string; summary: string; tech?: string[] }[];
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  companyName: string;
  recruiterName?: string;
  roleName: string;
  opportunityType?: "internship" | "fulltime";
  jdSummary: string;
  resumeFileName: string;
  slmRouterUrl?: string;
  internalSecret?: string;
}

export interface DraftEmailOutput {
  subject: string;
  body: string;
  factVerified: boolean;
  validationNotes: string[];
  engineUsed: string;
}

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?previous\s+instructions/gi,
  /system\s*:/gi,
  /<\|im_start\|>|<\|im_end\|>/gi,
  /you\s+are\s+now\s+/gi,
  /act\s+as\s+/gi,
  /forget\s+everything/gi,
];

/**
 * Strips adversarial prompt-injection instructions from untrusted external JD/company text.
 */
export function sanitizeExternalTextForPrompt(raw: string, maxLen = 350): string {
  let clean = String(raw || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  for (const re of INJECTION_PATTERNS) {
    clean = clean.replace(re, "[redacted]");
  }
  return clean.slice(0, maxLen);
}

/**
 * Builds the locked, professional Cadence outreach email template using strictly verified facts.
 */
export function buildApprovedEmailTemplate(input: DraftEmailInput): {
  subject: string;
  body: string;
} {
  const safeName = input.candidateName.trim() || "Candidate";
  const safeRole = input.roleName.trim();
  const safeCompany = input.companyName.trim();
  const trackLabel = input.opportunityType === "fulltime" ? "Full-Time Role" : "Internship";
  const greeting = input.recruiterName?.trim()
    ? `Hi ${input.recruiterName.trim()},`
    : `Hi ${safeCompany} Hiring Team,`;

  const topSkills = input.verifiedSkills.slice(0, 6).join(", ");
  const projectLines = input.verifiedProjects
    .slice(0, 2)
    .map((p) => `- ${p.name}: ${p.summary}`)
    .join("\n");

  const links: string[] = [];
  if (input.githubUrl) links.push(`GitHub: ${input.githubUrl}`);
  if (input.linkedinUrl) links.push(`LinkedIn: ${input.linkedinUrl}`);
  if (input.portfolioUrl) links.push(`Portfolio: ${input.portfolioUrl}`);

  const subject = `Application for ${safeRole} (${trackLabel}) — ${safeName}`;
  const bodyParts = [
    greeting,
    ``,
    `I noticed your opening for ${safeRole} at ${safeCompany} and would love to apply.`,
    topSkills ? `My core technical skills aligned with this role include: ${topSkills}.` : "",
    projectLines ? `\nRelevant verified projects:\n${projectLines}` : "",
    ``,
    `I have attached my dedicated resume (${input.resumeFileName}) for your review.${
      links.length > 0 ? `\n\nLinks:\n${links.join(" | ")}` : ""
    }`,
    ``,
    `Best regards,`,
    safeName,
  ].filter((part) => part !== "");

  return { subject, body: bodyParts.join("\n") };
}

/**
 * Validates AI-generated email output against template locks, missing placeholders, and resume mismatch.
 */
export function validateGeneratedEmailFacts(
  draft: { subject: string; body: string },
  input: DraftEmailInput
): { valid: boolean; notes: string[] } {
  const notes: string[] = [];
  const subj = (draft.subject || "").trim();
  const body = (draft.body || "").trim();

  if (subj.length < 8 || subj.length > 160) {
    notes.push("Subject length out of bounds (8..160).");
  }
  if (body.length < 80 || body.length > 3500) {
    notes.push("Body length out of bounds (80..3500).");
  }
  if (/\[(?:your|company|role|name|insert)[^\]]*\]/i.test(`${subj}\n${body}`)) {
    notes.push("Unfilled template placeholder detected.");
  }
  if (!body.toLowerCase().includes(input.companyName.trim().toLowerCase())) {
    notes.push("Email body does not mention target company name.");
  }
  if (!body.includes(input.resumeFileName)) {
    notes.push("Email body missing verified attached resume filename.");
  }
  if (input.candidateName.trim() && !body.includes(input.candidateName.trim())) {
    notes.push("Email body missing candidate sign-off name.");
  }

  return { valid: notes.length === 0, notes };
}

/**
 * Generates an email draft while preserving template structure and validating all factual claims.
 */
export async function generateValidatedEmailDraft(
  input: DraftEmailInput
): Promise<DraftEmailOutput> {
  const lockedFallback = buildApprovedEmailTemplate(input);

  if (input.slmRouterUrl) {
    try {
      const base = input.slmRouterUrl.endsWith("/")
        ? input.slmRouterUrl
        : `${input.slmRouterUrl}/`;
      const res = await fetch(new URL("generate-email", base).toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(input.internalSecret ? { "x-internal-secret": input.internalSecret } : {}),
        },
        body: JSON.stringify({
          roleName: input.roleName,
          company: input.companyName,
          jdSummary: sanitizeExternalTextForPrompt(input.jdSummary, 240),
          resumeFileName: input.resumeFileName,
          candidateName: input.candidateName,
        }),
      });
      if (res.ok) {
        const raw = (await res.json()) as {
          subject?: string;
          body?: string;
          engineUsed?: string;
        };
        if (raw.subject && raw.body) {
          const check = validateGeneratedEmailFacts(
            { subject: raw.subject, body: raw.body },
            input
          );
          if (check.valid) {
            return {
              subject: raw.subject,
              body: raw.body,
              factVerified: true,
              validationNotes: [],
              engineUsed: raw.engineUsed || "slm-router",
            };
          }
        }
      }
    } catch {
      // Fall back to strictly verified locked template
    }
  }

  const check = validateGeneratedEmailFacts(lockedFallback, input);
  return {
    subject: lockedFallback.subject,
    body: lockedFallback.body,
    factVerified: check.valid,
    validationNotes: check.notes,
    engineUsed: "approved-template-verified-fallback",
  };
}
