import crypto from "node:crypto";
import zlib from "node:zlib";

export interface ParsedResumeProject {
  name: string;
  summary: string;
  tech: string[];
}

export interface StructuredResumeProfile {
  candidateName: string;
  email: string;
  phone: string;
  education: string[];
  skills: string[];
  experience: string[];
  projects: ParsedResumeProject[];
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  rawSummary: string;
  confidenceScore: number;
  verifiedByUser: boolean;
}

const KNOWN_SKILLS = [
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Node.js",
  "Express",
  "Fastify",
  "Python",
  "FastAPI",
  "Django",
  "Flask",
  "Java",
  "Spring Boot",
  "C++",
  "Go",
  "Rust",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Docker",
  "Kubernetes",
  "AWS",
  "GCP",
  "Git",
  "GraphQL",
  "REST API",
  "Tailwind CSS",
  "HTML",
  "CSS",
  "BullMQ",
  "Linux",
  "CI/CD",
  "Terraform",
  "PyTorch",
  "TensorFlow",
  "LangChain",
];

const STRICT_DANGEROUS_PDF_REGEXES: { label: string; re: RegExp }[] = [
  { label: "/JavaScript", re: /\/JavaScript\b/ },
  { label: "/JS", re: /\/JS(?![A-Za-z0-9])/ },
  { label: "/Launch", re: /\/Launch\b/ },
  { label: "/RichMedia", re: /\/RichMedia\b/ },
  { label: "/EmbeddedFile", re: /\/EmbeddedFile\b/ },
  { label: "/SubmitForm", re: /\/SubmitForm\b/ },
  { label: "/ImportData", re: /\/ImportData\b/ },
];

function stripPdfBinaryStreams(rawLatin1: string): string {
  // Inspect only PDF object dictionaries/syntax so compressed Flate image/font bytes never false-trigger
  return rawLatin1.replace(/stream\r?\n[\s\S]*?\r?\n?endstream/g, "\nstream\nendstream");
}

function hasUnsafeOpenAction(objectSyntax: string): boolean {
  const re = /\/OpenAction\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(objectSyntax)) !== null) {
    const windowSlice = objectSyntax.slice(match.index, match.index + 240);
    // Allow standard PDF viewer zoom/page fit destinations like `/OpenAction [3 0 R /Fit]`
    if (/^\s*\/OpenAction\s*\[\s*\d+\s+\d+\s+R\s+\/(?:XYZ|Fit|FitH|FitV|FitR|FitB|FitBH|FitBV)\b/.test(windowSlice)) {
      continue;
    }
    if (/\/(?:JavaScript|JS|Launch|SubmitForm|ImportData|URI|GoToR)\b/.test(windowSlice)) {
      return true;
    }
  }
  return false;
}

export function validatePdfBuffer(
  buffer: Buffer,
  fileName: string
): { ok: true; sha256: string } | { ok: false; error: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    return { ok: false, error: "Uploaded file is empty or too small to be a PDF." };
  }
  if (buffer.length > 5 * 1024 * 1024) {
    return { ok: false, error: "PDF file exceeds 5 MB maximum upload limit." };
  }
  const safeName = fileName.trim().toLowerCase();
  if (safeName && !safeName.endsWith(".pdf")) {
    return { ok: false, error: "Only .pdf resume files are permitted." };
  }
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return {
      ok: false,
      error: "Invalid file signature: file must start with %PDF- magic header.",
    };
  }
  const objectSyntax = stripPdfBinaryStreams(buffer.toString("latin1"));
  for (const rule of STRICT_DANGEROUS_PDF_REGEXES) {
    if (rule.re.test(objectSyntax)) {
      return {
        ok: false,
        error: `Rejected PDF: potentially unsafe active token (${rule.label}) detected.`,
      };
    }
  }
  if (hasUnsafeOpenAction(objectSyntax)) {
    return {
      ok: false,
      error: "Rejected PDF: unsafe executable /OpenAction script detected.",
    };
  }
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return { ok: true, sha256 };
}

function extractPdfEmbeddedUris(buffer: Buffer): string[] {
  const raw = buffer.toString("latin1");
  const urls = new Set<string>();
  const scanChunk = (chunk: string) => {
    const uriRe = /\/URI\s*\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    for (const m of chunk.matchAll(uriRe)) {
      const val = m[1].replace(/\\([()\\])/g, "$1").trim();
      if (/^(?:https?:\/\/|mailto:)/i.test(val)) {
        urls.add(val);
      }
    }
  };
  scanChunk(raw);
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  for (const m of raw.matchAll(streamRe)) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
      scanChunk(inflated);
    } catch {
      // Ignore non-deflate streams
    }
  }
  return Array.from(urls).slice(0, 20);
}

export function cleanExtractedResumeText(rawText: string): string {
  return rawText
    .replace(/\r\n/g, "\n")
    .replace(/\ufb00/g, "ff")
    .replace(/\ufb01/g, "fi")
    .replace(/\ufb02/g, "fl")
    .replace(/\ufb03/g, "ffi")
    .replace(/\ufb04/g, "ffl")
    .replace(/([A-Za-z])-\n([a-z])/g, "$1$2")
    .replace(/[●▪◦‣▸►]/g, "• ")
    .replace(/[^\x09\x0A\x20-\x7E\u00A0-\u024F\u2013\u2014\u2022]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractPdfStringsFallback(buffer: Buffer): string {
  const raw = buffer.toString("latin1");
  const chunks: string[] = [];

  const collectTextOperators = (textStream: string) => {
    const tjMatches = textStream.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
    for (const m of tjMatches) {
      chunks.push(m[1].replace(/\\([()\\])/g, "$1"));
    }
    const tjArrMatches = textStream.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
    for (const arr of tjArrMatches) {
      const inner = arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
      let line = "";
      for (const s of inner) {
        line += s[1].replace(/\\([()\\])/g, "$1");
      }
      if (line.trim()) chunks.push(line);
    }
  };

  collectTextOperators(raw);

  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  for (const m of raw.matchAll(streamRe)) {
    const streamRaw = Buffer.from(m[1], "latin1");
    try {
      const inflated = zlib.inflateSync(streamRaw).toString("utf8");
      collectTextOperators(inflated);
    } catch {
      // Ignore non-deflate streams
    }
  }

  return chunks.join("\n").replace(/\r\n/g, "\n").trim();
}

export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  let pdfParseText = "";
  try {
    // Load internal entry directly so pdf-parse skips debug test-file lookup on import
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse/lib/pdf-parse.js") as (
      buf: Buffer
    ) => Promise<{ text?: string }>;
    const parsed = await pdfParse(buffer);
    pdfParseText = cleanExtractedResumeText(parsed?.text || "");
  } catch {
    // Fall back to zero-dependency stream parser below
  }
  if (pdfParseText.length >= 120) {
    return pdfParseText;
  }
  const fallbackText = cleanExtractedResumeText(extractPdfStringsFallback(buffer));
  return fallbackText.length > pdfParseText.length ? fallbackText : pdfParseText;
}

export async function inspectPdfBuffer(buffer: Buffer): Promise<{
  pdfType: "text" | "scanned";
  cleanedText: string;
  embeddedLinks: string[];
}> {
  const [cleanedText, embeddedLinks] = await Promise.all([
    extractTextFromPdfBuffer(buffer),
    Promise.resolve(extractPdfEmbeddedUris(buffer)),
  ]);
  const readableWords = cleanedText.match(/[A-Za-z]{2,}/g) || [];
  const pdfType: "text" | "scanned" =
    cleanedText.length >= 140 && readableWords.length >= 25 ? "text" : "scanned";
  return { pdfType, cleanedText, embeddedLinks };
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectSectionLines(lines: string[], sectionPattern: RegExp): string[] {
  const stopPattern =
    /^(education|experience|work experience|internships?|projects?|skills|technical skills|certifications?|achievements?|summary|objective|publications?)\b[:\s]*$/i;
  const collected: string[] = [];
  let active = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (sectionPattern.test(line) && line.length < 48) {
      active = true;
      continue;
    }
    if (active && stopPattern.test(line) && line.length < 48) {
      break;
    }
    if (active) {
      collected.push(line);
      if (collected.length >= 16) break;
    }
  }
  return collected;
}

export function extractStructuredProfileFromText(
  rawText: string,
  fileName = "",
  embeddedLinks: string[] = []
): StructuredResumeProfile {
  const mailtoUrl = embeddedLinks.find((u) => u.toLowerCase().startsWith("mailto:"));
  const httpLinks = embeddedLinks.filter((u) => /^https?:\/\//i.test(u));
  const combinedLinkText =
    httpLinks.length > 0 ? `${rawText}\n${httpLinks.join("\n")}` : rawText;

  const text = combinedLinkText.replace(/\r\n/g, "\n").trim();
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch
    ? emailMatch[0].toLowerCase()
    : mailtoUrl
      ? mailtoUrl.replace(/^mailto:/i, "").trim().toLowerCase()
      : "";

  const phoneMatch = text.match(
    /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)\d{3,5}[\s.-]?\d{4}/
  );
  const phone = phoneMatch ? phoneMatch[0].trim() : "";

  const githubMatch = text.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i);
  const githubPlain =
    !githubMatch && text.match(/\bgithub\.com\/[A-Za-z0-9_.-]+/i);
  const githubUrl = githubMatch
    ? githubMatch[0]
    : githubPlain
      ? `https://${githubPlain[0]}`
      : "";

  const linkedinMatch = text.match(
    /https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+/i
  );
  const linkedinPlain =
    !linkedinMatch && text.match(/\blinkedin\.com\/in\/[A-Za-z0-9_.-]+/i);
  const linkedinUrl = linkedinMatch
    ? linkedinMatch[0]
    : linkedinPlain
      ? `https://${linkedinPlain[0]}`
      : "";

  const allUrls = Array.from(text.matchAll(/https?:\/\/[^\s)>,;]+/gi)).map((m) => m[0]);
  const portfolioUrl =
    allUrls.find(
      (u) =>
        !/github\.com|linkedin\.com|gmail\.com|google\.com/i.test(u)
    ) || "";

  let candidateName = "";
  for (const line of lines.slice(0, 6)) {
    if (
      line.length >= 3 &&
      line.length <= 45 &&
      !/@|http|www\.|\d{5}|resume|curriculum|vitae/i.test(line) &&
      /^[A-Za-z][A-Za-z.\s'-]+$/.test(line)
    ) {
      candidateName = line;
      break;
    }
  }
  if (!candidateName && fileName) {
    const cleaned = fileName
      .replace(/\.pdf$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\b(resume|cv|final|updated)\b/gi, "")
      .trim();
    if (/^[A-Za-z\s]{3,36}$/.test(cleaned)) {
      candidateName = cleaned;
    }
  }

  const skillsFound = KNOWN_SKILLS.filter((sk) =>
    new RegExp(`(^|[^a-zA-Z0-9])${escapeRegExp(sk)}([^a-zA-Z0-9]|$)`, "i").test(
      text
    )
  );
  const skillLines = collectSectionLines(
    lines,
    /^(?:technical\s+)?skills?\b/i
  );
  for (const sLine of skillLines) {
    const tokens = sLine
      .replace(/^[^:]+:/, "")
      .split(/[,|•·]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 28 && !/@/.test(s));
    for (const tok of tokens) {
      if (!skillsFound.some((k) => k.toLowerCase() === tok.toLowerCase())) {
        skillsFound.push(tok);
      }
      if (skillsFound.length >= 20) break;
    }
  }

  let education = collectSectionLines(lines, /^education\b/i);
  if (education.length === 0) {
    education = lines
      .filter((l) =>
        /\b(b\.?tech|b\.?e\.?|m\.?tech|b\.?sc|bca|mca|university|institute|college|cgpa|gpa)\b/i.test(
          l
        )
      )
      .slice(0, 4);
  }

  const experience = collectSectionLines(
    lines,
    /^(?:work\s+)?(?:experience|internships?)\b/i
  ).slice(0, 6);

  const projectLines = collectSectionLines(lines, /^projects?\b/i);
  const projects: ParsedResumeProject[] = [];
  for (const pLine of projectLines) {
    const parts = pLine.split(/\s+[—–-]\s+|:\s+/);
    const name = (parts[0] || pLine).replace(/^[•*-]\s*/, "").slice(0, 60);
    const summary = parts.slice(1).join(" - ").trim() || pLine;
    const tech = KNOWN_SKILLS.filter((sk) =>
      pLine.toLowerCase().includes(sk.toLowerCase())
    ).slice(0, 5);
    if (name.length >= 3) {
      projects.push({ name, summary: summary.slice(0, 180), tech });
    }
    if (projects.length >= 5) break;
  }

  // Honest confidence calculation: never inflate when PDF text is sparse
  let confidence = 10;
  if (text.length >= 120) confidence += 15;
  if (candidateName) confidence += 15;
  if (email) confidence += 15;
  if (phone || githubUrl || linkedinUrl) confidence += 10;
  if (skillsFound.length >= 3) confidence += 15;
  if (education.length > 0) confidence += 10;
  if (projects.length > 0 || experience.length > 0) confidence += 10;
  confidence = Math.min(100, confidence);

  const rawSummary =
    text.length >= 30
      ? lines.slice(0, 5).join(" · ").slice(0, 280)
      : "Low text extracted from PDF; please verify and fill details manually.";

  return {
    candidateName,
    email,
    phone,
    education: education.slice(0, 5),
    skills: skillsFound.slice(0, 18),
    experience,
    projects,
    githubUrl,
    linkedinUrl,
    portfolioUrl,
    rawSummary,
    confidenceScore: confidence,
    verifiedByUser: false,
  };
}

export interface HybridParseResult {
  parsedProfile: StructuredResumeProfile;
  pdfType: "text" | "scanned";
  engineUsed: string;
  embeddedLinksCount: number;
}

export async function extractStructuredProfileHybrid(params: {
  buffer: Buffer;
  fileName: string;
  slmRouterUrl: string;
}): Promise<HybridParseResult> {
  const { pdfType, cleanedText, embeddedLinks } = await inspectPdfBuffer(params.buffer);
  const fallback = extractStructuredProfileFromText(
    cleanedText,
    params.fileName,
    embeddedLinks
  );

  try {
    const slmBase = params.slmRouterUrl.endsWith("/")
      ? params.slmRouterUrl
      : `${params.slmRouterUrl}/`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(new URL("parse-resume", slmBase).toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret":
          process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
      },
      signal: controller.signal,
      body: JSON.stringify({
        pdfType,
        cleanedText,
        embeddedLinks,
        pdfBase64:
          pdfType === "scanned" ? params.buffer.toString("base64") : undefined,
        fileName: params.fileName,
      }),
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        parsed?: {
          candidateName?: string;
          email?: string;
          phone?: string;
          education?: string[];
          skills?: string[];
          experience?: string[];
          projects?: ParsedResumeProject[];
          githubUrl?: string;
          linkedinUrl?: string;
          portfolioUrl?: string;
          rawSummary?: string;
          engineUsed?: string;
          modelUsed?: string;
        } | null;
      };

      const ai = json.parsed;
      if (json.ok && ai) {
        const mergedSkills = Array.from(
          new Set([
            ...(Array.isArray(ai.skills) ? ai.skills : []),
            ...fallback.skills,
          ])
        ).slice(0, 24);
        const merged: StructuredResumeProfile = {
          candidateName: ai.candidateName || fallback.candidateName,
          email: ai.email || fallback.email,
          phone: ai.phone || fallback.phone,
          education:
            Array.isArray(ai.education) && ai.education.length > 0
              ? ai.education.slice(0, 6)
              : fallback.education,
          skills: mergedSkills,
          experience:
            Array.isArray(ai.experience) && ai.experience.length > 0
              ? ai.experience.slice(0, 8)
              : fallback.experience,
          projects:
            Array.isArray(ai.projects) && ai.projects.length > 0
              ? ai.projects.slice(0, 8)
              : fallback.projects,
          githubUrl: ai.githubUrl || fallback.githubUrl,
          linkedinUrl: ai.linkedinUrl || fallback.linkedinUrl,
          portfolioUrl: ai.portfolioUrl || fallback.portfolioUrl,
          rawSummary: ai.rawSummary || fallback.rawSummary,
          confidenceScore: 15,
          verifiedByUser: false,
        };

        let conf = 20;
        if (merged.candidateName) conf += 15;
        if (merged.email) conf += 15;
        if (merged.phone || merged.githubUrl || merged.linkedinUrl) conf += 10;
        if (merged.skills.length >= 3) conf += 15;
        if (merged.education.length > 0) conf += 10;
        if (merged.projects.length > 0 || merged.experience.length > 0) conf += 15;
        merged.confidenceScore = Math.min(100, conf);

        return {
          parsedProfile: merged,
          pdfType,
          engineUsed: ai.engineUsed || "slm-json",
          embeddedLinksCount: embeddedLinks.length,
        };
      }
    }
  } catch {
    // Gracefully keep deterministic regex + embeddedLinks fallback
  }

  return {
    parsedProfile: fallback,
    pdfType,
    engineUsed: "deterministic-text-regex",
    embeddedLinksCount: embeddedLinks.length,
  };
}
