import fs from "node:fs";
import path from "node:path";

export type JobSource =
  | "Official Site"
  | "Startup Career"
  | "Wellfound"
  | "LinkedIn"
  | "Unstop"
  | "Direct HR";

export interface RoleResumeRecord {
  id: string;
  userId: string;
  roleName: string;
  keywords: string[];
  resumeFileName: string;
  resumeSizeKb: number;
  resumeUpdatedAt: string;
  resumePath: string;
  enabled: boolean;
}

export interface OpportunityRecord {
  id: string;
  userId: string;
  role: string;
  company: string;
  location: string;
  stipend: string;
  source: JobSource;
  sourceUrl: string;
  matchedRoleId: string;
  attachedResumeName: string;
  matchScore: number;
  postedAgo: string;
  techStack: string[];
  recipientEmail: string;
  mailStatus: "queued" | "sent" | "drafted" | "replied";
  jdSummary: string;
  tailoredResume: {
    headline: string;
    targetSummary: string;
    highlightedSkills: string[];
    featuredProjects: { name: string; impact: string; stack: string[] }[];
    atsScore: number;
  };
  emailDraft: {
    subject: string;
    body: string;
  };
}

interface JobsDb {
  roles: RoleResumeRecord[];
  opportunities: OpportunityRecord[];
}

function buildMinimalPdfBuffer(title: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, "");
  const streamContent = `BT /F1 14 Tf 50 750 Td (${safeTitle}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${streamContent.length} >> stream
${streamContent}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000340 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
410
%%EOF`;
  return Buffer.from(pdf, "utf8");
}

export class JobsMailStore {
  private readonly dbFile: string;
  readonly resumesDir: string;
  readonly outboxDir: string;

  constructor(dataDir: string) {
    this.dbFile = path.join(dataDir, "jobs-mail.json");
    this.resumesDir = path.join(dataDir, "resumes");
    this.outboxDir = path.join(dataDir, "outbox");

    for (const dir of [dataDir, this.resumesDir, this.outboxDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    if (!fs.existsSync(this.dbFile)) {
      fs.writeFileSync(
        this.dbFile,
        JSON.stringify({ roles: [], opportunities: [] }, null, 2),
        "utf8"
      );
    }
  }

  private read(): JobsDb {
    return JSON.parse(fs.readFileSync(this.dbFile, "utf8")) as JobsDb;
  }

  private write(db: JobsDb): void {
    fs.writeFileSync(this.dbFile, JSON.stringify(db, null, 2), "utf8");
  }

  private ensureSeeded(userId: string): void {
    const db = this.read();
    if (db.roles.some((r) => r.userId === userId)) return;

    const seedDefs = [
      {
        id: "role-fullstack",
        roleName: "Full-Stack Engineering Intern",
        keywords: ["Next.js", "TypeScript", "Node.js", "PostgreSQL", "Docker"],
        resumeFileName: "Om_Maurya_FullStack_Resume.pdf",
      },
      {
        id: "role-backend",
        roleName: "Backend & AI Automation Intern",
        keywords: ["Python", "FastAPI", "SLM", "Redis", "Microservices", "JWT"],
        resumeFileName: "Om_Maurya_Backend_AI_Resume.pdf",
      },
      {
        id: "role-frontend",
        roleName: "Frontend Developer Intern (React)",
        keywords: ["React", "TypeScript", "Tailwind CSS", "Design Systems"],
        resumeFileName: "Om_Maurya_Frontend_React_Resume.pdf",
      },
    ];

    const seededRoles: RoleResumeRecord[] = seedDefs.map((s) => {
      const pdfPath = path.join(this.resumesDir, `${userId}_${s.id}.pdf`);
      const buf = buildMinimalPdfBuffer(`Om Maurya - ${s.roleName}`);
      fs.writeFileSync(pdfPath, buf);
      return {
        id: s.id,
        userId,
        roleName: s.roleName,
        keywords: s.keywords,
        resumeFileName: s.resumeFileName,
        resumeSizeKb: Math.max(1, Math.round(buf.length / 1024)),
        resumeUpdatedAt: "Seeded default",
        resumePath: pdfPath,
        enabled: true,
      };
    });

    const seededJobs: OpportunityRecord[] = [
      {
        id: "job-101",
        userId,
        role: "Full-Stack Engineering Intern (Next.js + Node)",
        company: "LinearStack Labs",
        location: "Bengaluru · Hybrid",
        stipend: "INR 35,000 / mo",
        source: "Startup Career",
        sourceUrl: "https://linearstack.dev/careers/fullstack-intern",
        matchedRoleId: "role-fullstack",
        attachedResumeName: "Om_Maurya_FullStack_Resume.pdf",
        matchScore: 94,
        postedAgo: "2h ago",
        techStack: ["Next.js", "TypeScript", "PostgreSQL", "Redis", "Docker"],
        recipientEmail: "talent@linearstack.dev",
        mailStatus: "queued",
        jdSummary:
          "Build customer-facing workflow dashboards in Next.js + TypeScript, design REST microservices with JWT auth, and optimize PostgreSQL queries.",
        tailoredResume: {
          headline: "Full-Stack Developer · Next.js, TypeScript & Microservices",
          targetSummary:
            "Computer Science undergraduate experienced in shipping TypeScript/Next.js interfaces, JWT-authenticated Node/FastAPI microservices, and Redis job queues.",
          highlightedSkills: ["TypeScript", "Next.js 16", "Node.js", "PostgreSQL", "Redis", "Docker"],
          featuredProjects: [
            {
              name: "Cadence Automation Platform",
              impact: "Built modular API Gateway with JWT auth, Redis cron workers, and local SLM code review.",
              stack: ["Next.js", "FastAPI", "PostgreSQL", "Redis"],
            },
          ],
          atsScore: 93,
        },
        emailDraft: {
          subject: "Application: Full-Stack Engineering Intern — Om Maurya (Next.js / TS)",
          body: `Hi LinearStack Engineering Team,\n\nI noticed your opening for the Full-Stack Engineering Intern role on your startup careers page and wanted to share my profile directly.\n\nI have attached my Full-Stack Resume (Om_Maurya_FullStack_Resume.pdf) tailored to this role.\n\nBest regards,\nOm Maurya`,
        },
      },
      {
        id: "job-102",
        userId,
        role: "Backend & AI Automation Intern",
        company: "Kinetix Cloud",
        location: "Remote · India",
        stipend: "INR 30,000 / mo",
        source: "Official Site",
        sourceUrl: "https://kinetixcloud.io/careers#backend-ai-intern",
        matchedRoleId: "role-backend",
        attachedResumeName: "Om_Maurya_Backend_AI_Resume.pdf",
        matchScore: 89,
        postedAgo: "5h ago",
        techStack: ["Python", "FastAPI", "SLM / Ollama", "PostgreSQL", "JWT"],
        recipientEmail: "careers@kinetixcloud.io",
        mailStatus: "queued",
        jdSummary:
          "Work on internal LLM/SLM pipelines, FastAPI microservices, structured JSON extraction, and automated email/document workflows.",
        tailoredResume: {
          headline: "Backend & Applied AI Intern · FastAPI, Python & SLM Pipelines",
          targetSummary:
            "Backend-focused developer building low-latency Python FastAPI services, local Ollama SLM routers, and automated document pipelines.",
          highlightedSkills: ["Python", "FastAPI", "Ollama / Qwen2.5", "PostgreSQL", "Docker", "JWT"],
          featuredProjects: [
            {
              name: "SLM Code & Document Router",
              impact: "Orchestrated Qwen2.5-Coder and Llama3.2 models behind a unified inference gateway.",
              stack: ["Python", "FastAPI", "Ollama", "Docker"],
            },
          ],
          atsScore: 90,
        },
        emailDraft: {
          subject: "Backend & AI Automation Intern — Om Maurya (FastAPI / SLM)",
          body: `Hello Kinetix Cloud Team,\n\nI saw your Backend & AI Automation Intern listing on your official careers portal and attached my Backend & AI Resume (Om_Maurya_Backend_AI_Resume.pdf).\n\nThanks,\nOm Maurya`,
        },
      },
    ];

    db.roles.push(...seededRoles);
    db.opportunities.push(...seededJobs);
    this.write(db);
  }

  listRoles(userId: string): RoleResumeRecord[] {
    this.ensureSeeded(userId);
    return this.read().roles.filter((r) => r.userId === userId);
  }

  saveRoleWithPdf(params: {
    userId: string;
    roleId?: string;
    roleName: string;
    keywords: string[];
    resumeFileName: string;
    pdfBase64?: string;
  }): RoleResumeRecord {
    this.ensureSeeded(params.userId);
    const db = this.read();
    const id = params.roleId || `role-${Date.now()}`;
    const pdfPath = path.join(this.resumesDir, `${params.userId}_${id}.pdf`);
    const buf = params.pdfBase64
      ? Buffer.from(params.pdfBase64.replace(/^data:application\/pdf;base64,/, ""), "base64")
      : buildMinimalPdfBuffer(`Om Maurya - ${params.roleName}`);
    fs.writeFileSync(pdfPath, buf);

    const record: RoleResumeRecord = {
      id,
      userId: params.userId,
      roleName: params.roleName,
      keywords: params.keywords,
      resumeFileName: params.resumeFileName,
      resumeSizeKb: Math.max(1, Math.round(buf.length / 1024)),
      resumeUpdatedAt: "Uploaded just now",
      resumePath: pdfPath,
      enabled: true,
    };

    const idx = db.roles.findIndex((r) => r.id === id && r.userId === params.userId);
    if (idx >= 0) {
      db.roles[idx] = { ...db.roles[idx], ...record };
    } else {
      db.roles.push(record);
    }
    this.write(db);
    return record;
  }

  updateRole(
    userId: string,
    roleId: string,
    patch: Partial<RoleResumeRecord>
  ): RoleResumeRecord | null {
    this.ensureSeeded(userId);
    const db = this.read();
    const idx = db.roles.findIndex((r) => r.id === roleId && r.userId === userId);
    if (idx < 0) return null;
    db.roles[idx] = { ...db.roles[idx], ...patch };
    this.write(db);
    return db.roles[idx];
  }

  listOpportunities(userId: string): OpportunityRecord[] {
    this.ensureSeeded(userId);
    return this.read().opportunities.filter((o) => o.userId === userId);
  }

  addOpportunities(items: OpportunityRecord[]): void {
    const db = this.read();
    db.opportunities = [...items, ...db.opportunities];
    this.write(db);
  }

  findOpportunity(userId: string, jobId: string): OpportunityRecord | undefined {
    return this.listOpportunities(userId).find((o) => o.id === jobId);
  }

  updateOpportunity(
    userId: string,
    jobId: string,
    patch: Partial<OpportunityRecord>
  ): OpportunityRecord | null {
    const db = this.read();
    const idx = db.opportunities.findIndex(
      (o) => o.id === jobId && o.userId === userId
    );
    if (idx < 0) return null;
    db.opportunities[idx] = { ...db.opportunities[idx], ...patch };
    this.write(db);
    return db.opportunities[idx];
  }
}
