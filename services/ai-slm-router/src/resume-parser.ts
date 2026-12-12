import { SLM_CONFIG } from "./config.js";

export interface ParsedResumeProjectInput {
  name?: string;
  summary?: string;
  tech?: string[];
}

export interface SlmParsedResumeOutput {
  candidateName: string;
  email: string;
  phone: string;
  education: string[];
  skills: string[];
  experience: string[];
  projects: { name: string; summary: string; tech: string[] }[];
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  rawSummary: string;
  engineUsed: "groq-json" | "gemini-text" | "gemini-vision-ocr";
  modelUsed: string;
}

const RESUME_JSON_PROMPT = `You are a strict, high-accuracy resume extraction parser.
Extract structured candidate information from the provided resume into ONLY valid JSON with these exact keys:
{
  "candidateName": string,
  "email": string,
  "phone": string,
  "education": string[],
  "skills": string[],
  "experience": string[],
  "projects": [{ "name": string, "summary": string, "tech": string[] }],
  "githubUrl": string,
  "linkedinUrl": string,
  "portfolioUrl": string,
  "rawSummary": string
}

STRICT RULES:
1. Extract ONLY facts explicitly present in the resume text, PDF document, or embedded PDF hyperlinks.
2. NEVER invent, guess, or hallucinate companies, dates, degrees, skills, or URLs. Leave unknown fields as "" or [].
3. Keep each skill concise (1-4 words, max 24 skills).
4. Keep experience & education entries crisp one-line summaries (max 6 each).
5. Include embedded PDF /URI links in githubUrl, linkedinUrl, or portfolioUrl when they match.`;

let groqResumeCursor = 0;
let geminiResumeCursor = 0;

function rotateList<T>(items: T[], start: number): T[] {
  if (items.length <= 1) return items;
  const idx = ((start % items.length) + items.length) % items.length;
  return [...items.slice(idx), ...items.slice(0, idx)];
}

function asStringArray(val: unknown, maxItems = 24): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of val) {
    const s = String(item || "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeUrl(val: unknown): string {
  const s = String(val || "").trim().slice(0, 260);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(?:www\.)?(github\.com|linkedin\.com)\//i.test(s)) {
    return `https://${s}`;
  }
  return s.includes(".") && !s.includes(" ") ? `https://${s}` : "";
}

function validateSlmResumeJson(
  rawText: string | undefined,
  engineUsed: SlmParsedResumeOutput["engineUsed"],
  modelUsed: string
): SlmParsedResumeOutput | null {
  if (!rawText) return null;
  try {
    const cleaned = rawText.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    const jsonStart = cleaned.indexOf("{");
    const jsonEnd = cleaned.lastIndexOf("}");
    if (jsonStart < 0 || jsonEnd <= jsonStart) return null;
    const obj = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as Record<
      string,
      unknown
    >;

    const rawProjects = Array.isArray(obj.projects)
      ? (obj.projects as ParsedResumeProjectInput[])
      : [];
    const projects = rawProjects
      .map((p) => ({
        name: String(p?.name || "").replace(/\s+/g, " ").trim().slice(0, 80),
        summary: String(p?.summary || "").replace(/\s+/g, " ").trim().slice(0, 220),
        tech: asStringArray(p?.tech, 8),
      }))
      .filter((p) => p.name.length >= 2)
      .slice(0, 8);

    const candidateName = String(obj.candidateName || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    const emailRaw = String(obj.email || "").trim().toLowerCase();
    const email = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(emailRaw)
      ? emailRaw
      : "";

    const skills = asStringArray(obj.skills, 24);
    const education = asStringArray(obj.education, 6);
    const experience = asStringArray(obj.experience, 8);

    if (
      !candidateName &&
      !email &&
      skills.length === 0 &&
      education.length === 0 &&
      experience.length === 0 &&
      projects.length === 0
    ) {
      return null;
    }

    return {
      candidateName,
      email,
      phone: String(obj.phone || "").trim().slice(0, 40),
      education,
      skills,
      experience,
      projects,
      githubUrl: normalizeUrl(obj.githubUrl),
      linkedinUrl: normalizeUrl(obj.linkedinUrl),
      portfolioUrl: normalizeUrl(obj.portfolioUrl),
      rawSummary: String(obj.rawSummary || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 320),
      engineUsed,
      modelUsed,
    };
  } catch {
    return null;
  }
}

async function tryGroqTextExtract(
  cleanedText: string,
  embeddedLinks: string[],
  fileName: string
): Promise<SlmParsedResumeOutput | null> {
  const keys = SLM_CONFIG.getGroqApiKeys();
  if (keys.length === 0 || cleanedText.length < 40) return null;

  const start = groqResumeCursor;
  groqResumeCursor = (groqResumeCursor + 1) % keys.length;
  const orderedKeys = rotateList(keys, start);

  const models = Array.from(
    new Set([
      SLM_CONFIG.groqModel,
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
    ])
  );

  const userPrompt = `${RESUME_JSON_PROMPT}

File name: ${fileName}
Embedded PDF hyperlinks: ${embeddedLinks.length > 0 ? embeddedLinks.join(", ") : "None"}

Cleaned Resume Text:
${cleanedText.slice(0, 12000)}`;

  for (const apiKey of orderedKeys) {
    for (const model of models) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content: userPrompt }],
          }),
        });
        clearTimeout(timer);
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          break;
        }
        if (!res.ok) continue;
        const json = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const validated = validateSlmResumeJson(
          json.choices?.[0]?.message?.content,
          "groq-json",
          model
        );
        if (validated) return validated;
      } catch {
        // Try next model or API key
      }
    }
  }
  return null;
}

async function tryGeminiExtract(params: {
  cleanedText: string;
  embeddedLinks: string[];
  pdfBase64?: string;
  fileName: string;
  isScanned: boolean;
}): Promise<SlmParsedResumeOutput | null> {
  const keys = SLM_CONFIG.getGeminiApiKeys();
  if (keys.length === 0) return null;

  const start = geminiResumeCursor;
  geminiResumeCursor = (geminiResumeCursor + 1) % keys.length;
  const orderedKeys = rotateList(keys, start);

  const models = Array.from(
    new Set([
      SLM_CONFIG.geminiModel,
      "gemini-2.5-flash",
      "gemini-flash-latest",
      "gemini-3.5-flash-lite",
    ])
  );

  const parts: Record<string, unknown>[] = [];
  if (params.pdfBase64) {
    parts.push({
      inlineData: {
        mimeType: "application/pdf",
        data: params.pdfBase64.replace(/^data:application\/pdf;base64,/, ""),
      },
    });
  }
  parts.push({
    text: `${RESUME_JSON_PROMPT}

File name: ${params.fileName}
Detected PDF Type: ${params.isScanned ? "scanned/image-based PDF (perform OCR directly from the attached PDF pages)" : "text PDF"}
Embedded PDF hyperlinks: ${params.embeddedLinks.length > 0 ? params.embeddedLinks.join(", ") : "None"}
${params.cleanedText ? `\nExtracted Text Hint:\n${params.cleanedText.slice(0, 8000)}` : ""}`,
  });

  for (const apiKey of orderedKeys) {
    for (const model of models) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: "application/json",
              },
            }),
          }
        );
        clearTimeout(timer);
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          break;
        }
        if (!res.ok) continue;
        const json = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const rawOut = json.candidates?.[0]?.content?.parts?.[0]?.text;
        const validated = validateSlmResumeJson(
          rawOut,
          params.pdfBase64 ? "gemini-vision-ocr" : "gemini-text",
          model
        );
        if (validated) return validated;
      } catch {
        // Try next Gemini model / key
      }
    }
  }
  return null;
}

export async function parseResumeWithSlm(params: {
  pdfType: "text" | "scanned";
  cleanedText: string;
  embeddedLinks?: string[];
  pdfBase64?: string;
  fileName?: string;
}): Promise<SlmParsedResumeOutput | null> {
  const links = Array.isArray(params.embeddedLinks) ? params.embeddedLinks : [];
  const fileName = params.fileName || "Resume.pdf";

  if (params.pdfType === "scanned" && params.pdfBase64) {
    const ocrResult = await tryGeminiExtract({
      cleanedText: params.cleanedText,
      embeddedLinks: links,
      pdfBase64: params.pdfBase64,
      fileName,
      isScanned: true,
    });
    if (ocrResult) return ocrResult;
  }

  if (params.cleanedText.trim().length >= 40) {
    const groqResult = await tryGroqTextExtract(params.cleanedText, links, fileName);
    if (groqResult) return groqResult;

    const geminiTextResult = await tryGeminiExtract({
      cleanedText: params.cleanedText,
      embeddedLinks: links,
      pdfBase64: params.pdfBase64,
      fileName,
      isScanned: false,
    });
    if (geminiTextResult) return geminiTextResult;
  }

  return null;
}
