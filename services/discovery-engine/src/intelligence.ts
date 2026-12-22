import { safeFetchText } from "./security.js";
import type { FetchTextFn } from "./connectors.js";

export interface CompanyEnrichmentResult {
  industry: string;
  companyType: string;
  products: string[];
  services: string[];
  technologyStack: string[];
  careersUrl: string;
  publicEmails: Array<{ email: string; sourceUrl: string; evidenceSnippet: string }>;
  researchStatus: "RESEARCHED" | "PARTIAL";
}

const TECH_KEYWORDS = [
  "TypeScript",
  "JavaScript",
  "Node.js",
  "Python",
  "Java",
  "Go",
  "Rust",
  "React",
  "Next.js",
  "Fastify",
  "Express",
  "Spring Boot",
  "Django",
  "FastAPI",
  "PostgreSQL",
  "MongoDB",
  "Redis",
  "Docker",
  "Kubernetes",
  "AWS",
  "GCP",
  "PyTorch",
  "TensorFlow",
  "LangChain",
  "GraphQL",
];

const INDUSTRY_RULES: Array<{ industry: string; regex: RegExp }> = [
  { industry: "AI / ML", regex: /\b(artificial intelligence|machine learning|llm|generative ai|computer vision|nlp|deep learning)\b/i },
  { industry: "FinTech", regex: /\b(fintech|payments|banking|upi|lending|wealth|insurtech|ledger)\b/i },
  { industry: "Developer Tools", regex: /\b(devtools|sdk|api platform|observability|ci\/cd|cloud infrastructure|developer platform)\b/i },
  { industry: "SaaS", regex: /\b(saas|b2b software|workflow automation|crm|erp|enterprise cloud)\b/i },
  { industry: "EdTech", regex: /\b(edtech|learning platform|courses|students|upskilling)\b/i },
  { industry: "HealthTech", regex: /\b(healthtech|telemedicine|healthcare|diagnostics|clinical)\b/i },
  { industry: "IT Services", regex: /\b(it consulting|outsourcing|digital transformation|software agency|managed services)\b/i },
];

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export async function researchCompanyDomain(
  domain: string,
  fetcher: FetchTextFn = safeFetchText
): Promise<CompanyEnrichmentResult> {
  const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  const pages = [
    `https://${cleanDomain}/`,
    `https://${cleanDomain}/about`,
    `https://${cleanDomain}/products`,
    `https://${cleanDomain}/careers`,
    `https://${cleanDomain}/contact`,
  ];

  let combinedText = "";
  let careersUrl = "";
  let fetchedPages = 0;
  const emailMap = new Map<string, { email: string; sourceUrl: string; evidenceSnippet: string }>();

  for (const url of pages) {
    try {
      const res = await fetcher(url);
      if (!res.ok) continue;
      fetchedPages++;
      if (url.endsWith("/careers") && !careersUrl) {
        careersUrl = res.finalUrl;
      }
      const plain = res.text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      combinedText += ` ${plain}`;

      const found = res.text.match(EMAIL_RE) || [];
      for (const raw of found) {
        const email = raw.toLowerCase();
        if (email.endsWith(".png") || email.endsWith(".jpg") || email.endsWith(".svg")) continue;
        if (!emailMap.has(email)) {
          const idx = plain.toLowerCase().indexOf(email);
          const snippet =
            idx >= 0
              ? plain.slice(Math.max(0, idx - 50), Math.min(plain.length, idx + 80)).trim()
              : `Found on ${res.finalUrl}`;
          emailMap.set(email, { email, sourceUrl: res.finalUrl, evidenceSnippet: snippet });
        }
      }
    } catch {
      // Ignore single page fetch failure
    }
  }

  let industry = "Technology";
  for (const rule of INDUSTRY_RULES) {
    if (rule.regex.test(combinedText)) {
      industry = rule.industry;
      break;
    }
  }

  const companyType = /\b(consulting|agency|services|outsourcing)\b/i.test(combinedText)
    ? "Service / Consultancy"
    : /\b(seed|series a|startup|early-stage|yc)\b/i.test(combinedText)
    ? "Product Startup"
    : "Product / Tech Company";

  const technologyStack = TECH_KEYWORDS.filter((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(combinedText);
  });

  const products: string[] = [];
  if (/\bplatform\b/i.test(combinedText)) products.push("Cloud / SaaS Platform");
  if (/\bapi\b/i.test(combinedText)) products.push("Developer API");
  if (/\bmobile app|android|ios\b/i.test(combinedText)) products.push("Mobile App");

  const services: string[] = [];
  if (/\bconsulting\b/i.test(combinedText)) services.push("Engineering Consulting");
  if (/\bcloud\b/i.test(combinedText)) services.push("Cloud Solutions");

  return {
    industry,
    companyType,
    products,
    services,
    technologyStack,
    careersUrl,
    publicEmails: Array.from(emailMap.values()),
    researchStatus: fetchedPages > 0 ? "RESEARCHED" : "PARTIAL",
  };
}
