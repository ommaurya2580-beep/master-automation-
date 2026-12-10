import fs from "node:fs";
import path from "node:path";
import type { StructuredResumeProfile } from "./pdf-parser.js";

export type JobSource =
  | "Official Site"
  | "Startup Career"
  | "Wellfound"
  | "LinkedIn"
  | "Unstop"
  | "Direct HR";

export type OpportunityType = "internship" | "fulltime" | "both";
export type WorkMode = "remote" | "hybrid" | "onsite" | "any";

export interface ResumeRecord {
  id: string;
  userId: string;
  fileName: string;
  sha256Hash: string;
  storageDriver: "pg" | "local" | "s3";
  storageKey: string;
  sizeBytes: number;
  mimeType: string;
  version: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedProfileRecord extends StructuredResumeProfile {
  id: string;
  resumeId: string;
  userId: string;
  verifiedAt: string | null;
  updatedAt: string;
}

export interface RoleResumeMappingRecord {
  id: string;
  userId: string;
  roleId: string;
  resumeId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleResumeRecord {
  id: string;
  userId: string;
  roleName: string;
  keywords: string[];
  requiredSkills?: string[];
  resumeFileName: string;
  resumeSizeKb: number;
  resumeUpdatedAt: string;
  resumePath: string;
  enabled: boolean;
  opportunityType?: OpportunityType;
  preferredExperience?: string;
  locationPref?: string;
  workMode?: WorkMode;
  mappedResumeId?: string;
  parsedProfile?: ParsedProfileRecord | null;
  scheduleTimes?: string[];
  dailyQuota?: number;
  lastAutoSlot?: string;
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
  opportunityType?: "internship" | "fulltime";
  contactName?: string;
  verificationStatus?: "verified" | "risky" | "unverified";
  batchLabel?: string;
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

export interface MailAutomationSettingsRecord {
  userId: string;
  enabled: boolean;
  scheduleMode: "global" | "per-role";
  globalScheduleTimes: string[];
  scheduleTzOffset: number;
  dailyCap: number;
  lastAutoSlot: string;
  updatedAt: string;
}

export interface MailRunRecord {
  id: string;
  userId: string;
  opportunityId: string;
  roleId: string;
  roleName: string;
  company: string;
  recipientEmail: string;
  attachedResume: string;
  triggerSource: "manual-send" | "manual-batch" | "scheduled-cron" | "test-self";
  status: "sent" | "skipped" | "error";
  deliveryMode: string;
  messageId: string;
  gmailThreadId?: string;
  retryCount?: number;
  errorMessage: string;
  createdAt: string;
}

export interface GmailAccountRecord {
  id: string;
  userId: string;
  email: string;
  providerMode: "oauth2" | "smtp_adapter";
  status: "active" | "revoked" | "disconnected" | "error";
  lastError: string;
  lastCheckedAt: string;
  updatedAt: string;
}

export interface OAuthTokenMetaRecord {
  id: string;
  gmailAccountId: string;
  userId: string;
  vaultCredId: string;
  expiresAt: string | null;
  scopes: string[];
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

interface JobsDb {
  roles: RoleResumeRecord[];
  resumes?: ResumeRecord[];
  parsedProfiles?: ParsedProfileRecord[];
  roleMappings?: RoleResumeMappingRecord[];
  opportunities: OpportunityRecord[];
  mailSettings?: MailAutomationSettingsRecord[];
  mailRuns?: MailRunRecord[];
  gmailAccounts?: GmailAccountRecord[];
  oauthTokens?: OAuthTokenMetaRecord[];
  auditLogs?: AuditLogRecord[];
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
    const db = this.read();
    const mappings = (db.roleMappings || []).filter((m) => m.userId === userId);
    const profiles = (db.parsedProfiles || []).filter((p) => p.userId === userId);
    return db.roles
      .filter((r) => r.userId === userId)
      .map((r) => {
        const mapped = mappings.find((m) => m.roleId === r.id);
        const prof = mapped
          ? profiles.find((p) => p.resumeId === mapped.resumeId) || null
          : null;
        return {
          ...r,
          requiredSkills: r.requiredSkills || r.keywords,
          opportunityType: r.opportunityType || "both",
          preferredExperience: r.preferredExperience || "Fresher / 0-2 yrs",
          locationPref: r.locationPref || "Any / Remote",
          workMode: r.workMode || "any",
          dailyQuota: r.dailyQuota ?? 5,
          scheduleTimes: r.scheduleTimes || ["09:30"],
          mappedResumeId: mapped?.resumeId || r.mappedResumeId || "",
          parsedProfile: prof || r.parsedProfile || null,
        };
      });
  }

  saveRoleWithPdf(params: {
    userId: string;
    roleId?: string;
    roleName: string;
    keywords: string[];
    resumeFileName: string;
    pdfBase64?: string;
    opportunityType?: OpportunityType;
    preferredExperience?: string;
    locationPref?: string;
    workMode?: WorkMode;
    dailyQuota?: number;
    scheduleTimes?: string[];
  }): RoleResumeRecord {
    this.ensureSeeded(params.userId);
    const db = this.read();
    const id = params.roleId || `role-${Date.now()}`;
    const pdfPath = path.join(this.resumesDir, `${params.userId}_${id}.pdf`);
    const buf = params.pdfBase64
      ? Buffer.from(params.pdfBase64.replace(/^data:application\/pdf;base64,/, ""), "base64")
      : buildMinimalPdfBuffer(`Cadence Resume - ${params.roleName}`);
    fs.writeFileSync(pdfPath, buf);

    const record: RoleResumeRecord = {
      id,
      userId: params.userId,
      roleName: params.roleName,
      keywords: params.keywords,
      requiredSkills: params.keywords,
      resumeFileName: params.resumeFileName,
      resumeSizeKb: Math.max(1, Math.round(buf.length / 1024)),
      resumeUpdatedAt: "Uploaded just now",
      resumePath: pdfPath,
      enabled: true,
      opportunityType: params.opportunityType || "both",
      preferredExperience: params.preferredExperience || "Fresher / 0-2 yrs",
      locationPref: params.locationPref || "Any / Remote",
      workMode: params.workMode || "any",
      dailyQuota: params.dailyQuota ?? 5,
      scheduleTimes: params.scheduleTimes || ["09:30"],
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
    db.roles[idx] = {
      ...db.roles[idx],
      ...patch,
      ...(patch.requiredSkills ? { keywords: patch.requiredSkills } : {}),
      ...(patch.keywords && !patch.requiredSkills ? { requiredSkills: patch.keywords } : {}),
    };
    this.write(db);
    return db.roles[idx];
  }

  deleteRole(userId: string, roleId: string): boolean {
    const db = this.read();
    const before = db.roles.length;
    db.roles = db.roles.filter((r) => !(r.userId === userId && r.id === roleId));
    if (db.roles.length === before) return false;
    db.roleMappings = (db.roleMappings || []).filter(
      (m) => !(m.userId === userId && m.roleId === roleId)
    );
    this.write(db);
    return true;
  }

  listResumes(
    userId: string
  ): (ResumeRecord & {
    parsedProfile: ParsedProfileRecord | null;
    mappedRoleIds: string[];
  })[] {
    const db = this.read();
    const profiles = (db.parsedProfiles || []).filter((p) => p.userId === userId);
    const mappings = (db.roleMappings || []).filter((m) => m.userId === userId);
    return (db.resumes || [])
      .filter((r) => r.userId === userId)
      .map((r) => ({
        ...r,
        parsedProfile: profiles.find((p) => p.resumeId === r.id) || null,
        mappedRoleIds: mappings
          .filter((m) => m.resumeId === r.id)
          .map((m) => m.roleId),
      }));
  }

  getResumeRecord(userId: string, resumeId: string): ResumeRecord | null {
    return (
      (this.read().resumes || []).find(
        (r) => r.userId === userId && r.id === resumeId
      ) || null
    );
  }

  saveNormalizedResume(params: {
    userId: string;
    resumeId?: string;
    fileName: string;
    sha256Hash: string;
    storageDriver: "pg" | "local" | "s3";
    storageKey: string;
    sizeBytes: number;
    parsedProfile: StructuredResumeProfile;
  }): { resume: ResumeRecord; parsedProfile: ParsedProfileRecord } {
    const db = this.read();
    const now = new Date().toISOString();
    const resumes = db.resumes || [];
    const existing = params.resumeId
      ? resumes.find((r) => r.userId === params.userId && r.id === params.resumeId)
      : undefined;
    const id = existing ? existing.id : params.resumeId || `res-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const version = existing ? existing.version + 1 : 1;

    const resume: ResumeRecord = {
      id,
      userId: params.userId,
      fileName: params.fileName,
      sha256Hash: params.sha256Hash,
      storageDriver: params.storageDriver,
      storageKey: params.storageKey,
      sizeBytes: params.sizeBytes,
      mimeType: "application/pdf",
      version,
      isActive: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const profile: ParsedProfileRecord = {
      id: `prof-${id}`,
      resumeId: id,
      userId: params.userId,
      ...params.parsedProfile,
      verifiedByUser: false,
      verifiedAt: null,
      updatedAt: now,
    };

    db.resumes = [resume, ...resumes.filter((r) => !(r.userId === params.userId && r.id === id))];
    db.parsedProfiles = [
      profile,
      ...(db.parsedProfiles || []).filter((p) => !(p.userId === params.userId && p.resumeId === id)),
    ];
    this.write(db);
    return { resume, parsedProfile: profile };
  }

  verifyParsedProfile(
    userId: string,
    resumeId: string,
    patch: Partial<StructuredResumeProfile> & { verifiedByUser?: boolean }
  ): ParsedProfileRecord | null {
    const db = this.read();
    const profiles = db.parsedProfiles || [];
    const idx = profiles.findIndex(
      (p) => p.userId === userId && p.resumeId === resumeId
    );
    if (idx < 0) return null;
    const now = new Date().toISOString();
    const verified = patch.verifiedByUser ?? true;
    const next: ParsedProfileRecord = {
      ...profiles[idx],
      ...patch,
      verifiedByUser: verified,
      verifiedAt: verified ? now : profiles[idx].verifiedAt,
      updatedAt: now,
    };
    profiles[idx] = next;
    db.parsedProfiles = profiles;
    this.write(db);
    return next;
  }

  mapRoleToResume(
    userId: string,
    roleId: string,
    resumeId: string
  ): { mapping: RoleResumeMappingRecord; role: RoleResumeRecord } | null {
    const db = this.read();
    const roleIdx = db.roles.findIndex((r) => r.userId === userId && r.id === roleId);
    const resume = (db.resumes || []).find(
      (r) => r.userId === userId && r.id === resumeId
    );
    if (roleIdx < 0 || !resume) return null;

    const now = new Date().toISOString();
    const existing = (db.roleMappings || []).find(
      (m) => m.userId === userId && m.roleId === roleId
    );
    const mapping: RoleResumeMappingRecord = {
      id: existing?.id || `map-${roleId}`,
      userId,
      roleId,
      resumeId,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    db.roleMappings = [
      mapping,
      ...(db.roleMappings || []).filter(
        (m) => !(m.userId === userId && m.roleId === roleId)
      ),
    ];
    db.roles[roleIdx] = {
      ...db.roles[roleIdx],
      mappedResumeId: resume.id,
      resumeFileName: resume.fileName,
      resumeSizeKb: Math.max(1, Math.round(resume.sizeBytes / 1024)),
      resumeUpdatedAt: `v${resume.version} mapped`,
      resumePath: resume.storageDriver === "local" ? resume.storageKey : db.roles[roleIdx].resumePath,
    };
    db.opportunities = db.opportunities.map((o) =>
      o.userId === userId && o.matchedRoleId === roleId
        ? { ...o, attachedResumeName: resume.fileName }
        : o
    );
    this.write(db);
    return { mapping, role: db.roles[roleIdx] };
  }

  deleteResume(
    userId: string,
    resumeId: string
  ): { ok: true; deleted: ResumeRecord } | { ok: false; conflict?: boolean; error: string } {
    const db = this.read();
    const target = (db.resumes || []).find(
      (r) => r.userId === userId && r.id === resumeId
    );
    if (!target) return { ok: false, error: "Resume not found" };
    const activeMaps = (db.roleMappings || []).filter(
      (m) => m.userId === userId && m.resumeId === resumeId
    );
    if (activeMaps.length > 0) {
      return {
        ok: false,
        conflict: true,
        error: "Resume is currently mapped to active role(s). Remap or delete the role first.",
      };
    }
    db.resumes = (db.resumes || []).filter(
      (r) => !(r.userId === userId && r.id === resumeId)
    );
    db.parsedProfiles = (db.parsedProfiles || []).filter(
      (p) => !(p.userId === userId && p.resumeId === resumeId)
    );
    this.write(db);
    return { ok: true, deleted: target };
  }

  listRoleMappings(userId: string): RoleResumeMappingRecord[] {
    return (this.read().roleMappings || []).filter((m) => m.userId === userId);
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

  getMailSettings(userId: string): MailAutomationSettingsRecord {
    const db = this.read();
    const existing = (db.mailSettings || []).find((s) => s.userId === userId);
    if (existing) return existing;
    return {
      userId,
      enabled: false,
      scheduleMode: "global",
      globalScheduleTimes: ["09:30"],
      scheduleTzOffset: -330,
      dailyCap: 15,
      lastAutoSlot: "",
      updatedAt: new Date().toISOString(),
    };
  }

  updateMailSettings(
    userId: string,
    patch: Partial<Omit<MailAutomationSettingsRecord, "userId" | "updatedAt">>
  ): MailAutomationSettingsRecord {
    const db = this.read();
    const current = this.getMailSettings(userId);
    const next: MailAutomationSettingsRecord = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };
    const rest = (db.mailSettings || []).filter((s) => s.userId !== userId);
    this.write({ ...db, mailSettings: [next, ...rest] });
    return next;
  }

  insertMailRun(run: Omit<MailRunRecord, "createdAt">): MailRunRecord {
    const db = this.read();
    const created: MailRunRecord = {
      ...run,
      createdAt: new Date().toISOString(),
    };
    const runs = [created, ...(db.mailRuns || [])].slice(0, 200);
    this.write({ ...db, mailRuns: runs });
    return created;
  }

  listMailRuns(userId: string, limit = 30): MailRunRecord[] {
    return (this.read().mailRuns || [])
      .filter((r) => r.userId === userId)
      .slice(0, limit);
  }

  upsertGmailAccount(
    account: Omit<GmailAccountRecord, "lastCheckedAt" | "updatedAt">
  ): GmailAccountRecord {
    const db = this.read();
    const now = new Date().toISOString();
    const next: GmailAccountRecord = {
      ...account,
      lastCheckedAt: now,
      updatedAt: now,
    };
    const rest = (db.gmailAccounts || []).filter((a) => a.userId !== account.userId);
    this.write({ ...db, gmailAccounts: [next, ...rest] });
    return next;
  }

  getGmailAccount(userId: string): GmailAccountRecord | null {
    return (this.read().gmailAccounts || []).find((a) => a.userId === userId) || null;
  }

  markGmailAccountStatus(
    userId: string,
    status: GmailAccountRecord["status"],
    lastError = ""
  ): void {
    const db = this.read();
    const now = new Date().toISOString();
    const updated = (db.gmailAccounts || []).map((a) =>
      a.userId === userId
        ? { ...a, status, lastError, lastCheckedAt: now, updatedAt: now }
        : a
    );
    this.write({ ...db, gmailAccounts: updated });
  }

  upsertOAuthTokenMeta(
    meta: Omit<OAuthTokenMetaRecord, "updatedAt">
  ): OAuthTokenMetaRecord {
    const db = this.read();
    const next: OAuthTokenMetaRecord = {
      ...meta,
      updatedAt: new Date().toISOString(),
    };
    const rest = (db.oauthTokens || []).filter((t) => t.userId !== meta.userId);
    this.write({ ...db, oauthTokens: [next, ...rest] });
    return next;
  }

  getOAuthTokenMeta(userId: string): OAuthTokenMetaRecord | null {
    return (this.read().oauthTokens || []).find((t) => t.userId === userId) || null;
  }

  insertAuditLog(entry: Omit<AuditLogRecord, "createdAt">): AuditLogRecord {
    const db = this.read();
    const created: AuditLogRecord = {
      ...entry,
      createdAt: new Date().toISOString(),
    };
    const logs = [created, ...(db.auditLogs || [])].slice(0, 300);
    this.write({ ...db, auditLogs: logs });
    return created;
  }

  listAuditLogs(userId: string, limit = 50): AuditLogRecord[] {
    return (this.read().auditLogs || [])
      .filter((l) => l.userId === userId)
      .slice(0, limit);
  }
}
