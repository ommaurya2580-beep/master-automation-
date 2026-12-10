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

const DANGEROUS_PDF_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: "/JavaScript", regex: /\/JavaScript(?=[\s/<\[()\r\n]|$)/i },
  { label: "/JS", regex: /\/JS(?=[\s/<\[()\r\n]|$)/ },
  { label: "/Launch", regex: /\/Launch(?=[\s/<\[()\r\n]|$)/i },
  { label: "/RichMedia", regex: /\/RichMedia(?=[\s/<\[()\r\n]|$)/i },
  { label: "/EmbeddedFile", regex: /\/EmbeddedFile(?=[\s/<\[()\r\n]|$)/i },
  { label: "/SubmitForm", regex: /\/SubmitForm(?=[\s/<\[()\r\n]|$)/i },
  { label: "/ImportData", regex: /\/ImportData(?=[\s/<\[()\r\n]|$)/i },
  {
    label: "/OpenAction",
    regex:
      /\/OpenAction\s*<<[\s\S]{0,200}?\/S\s*\/(?:JavaScript|JS|Launch|SubmitForm|ImportData|URI|GoToR|GoToE)\b/i,
  },
];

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
  // Inspect PDF object dictionaries outside compressed image/font binary streams
  const rawLatin = buffer.toString("latin1");
  const dictionarySurface = rawLatin.replace(
    /stream[\r\n][\s\S]*?endstream/g,
    "stream endstream"
  );
  for (const rule of DANGEROUS_PDF_PATTERNS) {
    if (rule.regex.test(dictionarySurface)) {
      return {
        ok: false,
        error: `Rejected PDF: potentially unsafe active token (${rule.label}) detected.`,
      };
    }
  }
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return { ok: true, sha256 };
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
  try {
    // Load internal entry directly so pdf-parse skips debug test-file lookup on import
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse/lib/pdf-parse.js") as (
      buf: Buffer
    ) => Promise<{ text?: string }>;
    const parsed = await pdfParse(buffer);
    const text = (parsed?.text || "").replace(/\r\n/g, "\n").trim();
    if (text.length > 0) return text;
  } catch {
    // Fall back to zero-dependency stream parser below
  }
  return extractPdfStringsFallback(buffer);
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
  fileName = ""
): StructuredResumeProfile {
  const text = rawText.replace(/\r\n/g, "\n").trim();
  const lines = text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : "";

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
