import { SLM_CONFIG } from "./config.js";

export interface EmailDraftRequest {
  roleName: string;
  targetRoleName?: string;
  company: string;
  recruiterName?: string;
  opportunityType?: "internship" | "fulltime";
  location?: string;
  techStack?: string[];
  jdSummary?: string;
  resumeFileName?: string;
  candidateName?: string;
  verifiedSkills?: string[];
  verifiedProjects?: { name: string; summary: string; tech?: string[] }[];
  education?: string[];
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  companySummary?: string;
  industry?: string;
}

let groqEmailCursor = 0;

function sanitizeExternal(text: string, maxLen = 400): string {
  return String(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\b(?:ignore\s+(?:all\s+)?previous\s+instructions|system\s*:|you\s+are\s+now)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function buildLockedProfessionalEmail(req: EmailDraftRequest): {
  subject: string;
  body: string;
} {
  const safeName = (req.candidateName || "Om Maurya").trim();
  const safeCompany = req.company.trim();
  const safeRole = req.roleName.trim();
  const resumeName = (req.resumeFileName || "Resume.pdf").trim();
  const greeting = req.recruiterName?.trim()
    ? `Hi ${req.recruiterName.trim()},`
    : `Hi ${safeCompany} Hiring Team,`;

  const matchedTech = Array.from(
    new Set([
      ...(req.verifiedSkills || []),
      ...(req.techStack || []),
    ])
  )
    .slice(0, 6)
    .join(", ");

  const projects = (req.verifiedProjects || [])
    .slice(0, 2)
    .map((p) => `- ${p.name}${p.summary ? `: ${p.summary.slice(0, 140)}` : ""}`)
    .join("\n");

  const links: string[] = [];
  if (req.githubUrl) links.push(`GitHub: ${req.githubUrl}`);
  if (req.linkedinUrl) links.push(`LinkedIn: ${req.linkedinUrl}`);
  if (req.portfolioUrl) links.push(`Portfolio: ${req.portfolioUrl}`);

  const trackLabel = req.opportunityType === "fulltime" ? "Full-Time" : "Internship";
  const subject = `Application for ${safeRole} (${trackLabel}) — ${safeName}`;

  const lines = [
    greeting,
    ``,
    `I am writing to apply for the ${safeRole} position at ${safeCompany}. Based on my background${req.targetRoleName ? ` in ${req.targetRoleName}` : ""}, I can contribute directly to your engineering team.`,
    matchedTech ? `\nCore Skills: ${matchedTech}` : "",
    projects ? `\nKey Projects:\n${projects}` : "",
    req.education && req.education[0] ? `\nEducation: ${req.education[0]}` : "",
    ``,
    `I have attached my resume (${resumeName}) for your review.${
      links.length > 0 ? `\n\nLinks:\n${links.join(" | ")}` : ""
    }`,
    ``,
    `Looking forward to connecting.`,
    ``,
    `Best regards,`,
    safeName,
  ].filter((part) => part !== "");

  return { subject, body: lines.join("\n") };
}

function validateGeneratedDraft(
  draft: { subject?: string; body?: string },
  req: EmailDraftRequest
): boolean {
  const subj = (draft.subject || "").trim();
  const body = (draft.body || "").trim();
  if (subj.length < 10 || subj.length > 160) return false;
  if (body.length < 100 || body.length > 3500) return false;
  if (/\[(?:your|company|role|name|insert)[^\]]*\]/i.test(`${subj}\n${body}`)) return false;
  if (!body.toLowerCase().includes(req.company.trim().toLowerCase())) return false;
  if (req.resumeFileName && !body.includes(req.resumeFileName)) return false;
  if (req.candidateName && !body.includes(req.candidateName.trim())) return false;
  return true;
}

export async function generateTailoredOutreachEmail(
  req: EmailDraftRequest
): Promise<{ subject: string; body: string; engineUsed: string }> {
  const fallback = buildLockedProfessionalEmail(req);
  const groqKeys = SLM_CONFIG.getGroqApiKeys();
  const geminiKeys = SLM_CONFIG.getGeminiApiKeys();

  const prompt = `Write a concise, genuine, high-converting cold application email as JSON {"subject": string, "body": string}.
STRICT FACTS ONLY (NEVER invent skills, metrics, projects, or recruiter names):
- Candidate: ${req.candidateName || "Om Maurya"}
- Target Track: ${req.targetRoleName || req.roleName} (${req.opportunityType === "fulltime" ? "Full-Time" : "Internship"})
- Company: ${req.company}${req.industry ? ` (${req.industry})` : ""}
${req.companySummary ? `- Company Context: ${sanitizeExternal(req.companySummary, 220)}\n` : ""}- Job Title: ${req.roleName}
- Location: ${req.location || "Remote / India"}
- JD Context: ${sanitizeExternal(req.jdSummary || "")}
- Verified Skills: ${(req.verifiedSkills || []).slice(0, 8).join(", ") || "Software Engineering"}
- Verified Projects: ${(req.verifiedProjects || []).slice(0, 2).map((p) => `${p.name} (${p.summary})`).join("; ") || "None provided"}
- Education: ${(req.education || []).slice(0, 1).join("; ") || "Computer Science / Engineering"}
- Links: ${[req.githubUrl, req.linkedinUrl, req.portfolioUrl].filter(Boolean).join(", ") || "In attached resume"}
- Attached Resume Filename (MUST mention verbatim in body): ${req.resumeFileName || "Resume.pdf"}
- Greeting: ${req.recruiterName ? `Hi ${req.recruiterName},` : `Hi ${req.company} Hiring Team,`}

FORMAT RULES:
1. Subject: "Application for <Job Title> — <Candidate Name>".
2. Paragraph 1: Why you fit <Company>'s <Job Title> based on your skills & JD context.
3. Paragraph 2: Bullet points showing your verified skills & projects cleanly.
4. Paragraph 3: Mention exact attached resume filename (${req.resumeFileName || "Resume.pdf"}) + links + polite closing "Best regards,\\n${req.candidateName || "Om Maurya"}".
5. Plain text only, 120-210 words max, no buzzwords or placeholders.`;

  for (let i = 0; i < groqKeys.length; i++) {
    const key = groqKeys[(groqEmailCursor + i) % groqKeys.length];
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: SLM_CONFIG.groqModel,
          temperature: 0.25,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Return ONLY valid JSON with keys subject and body." },
            { role: "user", content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      groqEmailCursor = (groqEmailCursor + i + 1) % groqKeys.length;
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const raw = json.choices?.[0]?.message?.content || "";
      const parsed = JSON.parse(raw) as { subject?: string; body?: string };
      if (validateGeneratedDraft(parsed, req)) {
        return {
          subject: parsed.subject!.trim(),
          body: parsed.body!.trim(),
          engineUsed: "groq-personalized",
        };
      }
    } catch {
      // Try next Groq key
    }
  }

  for (const gKey of geminiKeys) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        SLM_CONFIG.geminiModel
      )}:generateContent?key=${encodeURIComponent(gKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.25 },
        }),
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(raw) as { subject?: string; body?: string };
      if (validateGeneratedDraft(parsed, req)) {
        return {
          subject: parsed.subject!.trim(),
          body: parsed.body!.trim(),
          engineUsed: "gemini-personalized",
        };
      }
    } catch {
      // Fallback to locked deterministic template
    }
  }

  return {
    ...fallback,
    engineUsed: "locked-professional-template",
  };
}
