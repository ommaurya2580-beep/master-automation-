import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import {
  type AuditLogRecord,
  type CompanyRecord,
  type ContactRecord,
  type ContactSourceRecord,
  type DiscoveryRunRecord,
  type EmailCampaignRecord,
  type GmailAccountRecord,
  JobsMailStore,
  type MailAutomationSettingsRecord,
  type MailRunRecord,
  type OAuthTokenMetaRecord,
  type OpportunityRecord,
  type OpportunityType,
  type ParsedProfileRecord,
  type ResumeRecord,
  type RoleResumeMappingRecord,
  type RoleResumeRecord,
  type SourceBreakdownEntry,
  type SourceCursorRecord,
  type SuppressionRecord,
  type WorkMode,
} from "./store.js";
import type { ContactVerificationStatus } from "./contact-verifier.js";
import type { MatchBreakdown } from "./matching-engine.js";
import type { StructuredResumeProfile } from "./pdf-parser.js";
import {
  loadResumeBlob,
  removeResumeBlob,
  type ResumeStorageDriver,
  storeResumeBlob,
} from "./storage.js";

const { Pool } = pg;

export interface RoleWithBuffer extends RoleResumeRecord {
  pdfBuffer?: Buffer;
}

export interface ResumeWithDetails extends ResumeRecord {
  parsedProfile: ParsedProfileRecord | null;
  mappedRoleIds: string[];
}

export interface IJobsMailRepo {
  readonly outboxDir: string;
  readonly resumesDir: string;
  listRoles(userId: string): Promise<RoleWithBuffer[]>;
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
  }): Promise<RoleWithBuffer>;
  updateRole(
    userId: string,
    roleId: string,
    patch: Partial<RoleResumeRecord>
  ): Promise<RoleWithBuffer | null>;
  deleteRole(userId: string, roleId: string): Promise<boolean>;
  listResumes(userId: string): Promise<ResumeWithDetails[]>;
  getResumeWithBuffer(
    userId: string,
    resumeId: string
  ): Promise<{
    resume: ResumeRecord;
    parsedProfile: ParsedProfileRecord | null;
    pdfBuffer?: Buffer;
  } | null>;
  saveNormalizedResume(params: {
    userId: string;
    resumeId?: string;
    fileName: string;
    sha256Hash: string;
    buffer: Buffer;
    parsedProfile: StructuredResumeProfile;
    preStored?: { storageDriver: ResumeStorageDriver; storageKey: string; version?: number };
  }): Promise<{ resume: ResumeRecord; parsedProfile: ParsedProfileRecord }>;
  verifyParsedProfile(
    userId: string,
    resumeId: string,
    patch: Partial<StructuredResumeProfile> & { verifiedByUser?: boolean }
  ): Promise<ParsedProfileRecord | null>;
  mapRoleToResume(
    userId: string,
    roleId: string,
    resumeId: string
  ): Promise<{ mapping: RoleResumeMappingRecord; role: RoleWithBuffer } | null>;
  deleteResume(
    userId: string,
    resumeId: string
  ): Promise<{ ok: true; deleted: ResumeRecord } | { ok: false; conflict?: boolean; error: string }>;
  getResumeBufferForRole(
    userId: string,
    roleId: string
  ): Promise<{ fileName: string; buffer: Buffer } | null>;
  listOpportunities(userId: string): Promise<OpportunityRecord[]>;
  addOpportunities(items: OpportunityRecord[]): Promise<void>;
  findOpportunity(
    userId: string,
    jobId: string
  ): Promise<OpportunityRecord | undefined>;
  updateOpportunity(
    userId: string,
    jobId: string,
    patch: Partial<OpportunityRecord>
  ): Promise<OpportunityRecord | null>;
  getMailSettings(userId: string): Promise<MailAutomationSettingsRecord>;
  updateMailSettings(
    userId: string,
    patch: Partial<Omit<MailAutomationSettingsRecord, "userId" | "updatedAt">>
  ): Promise<MailAutomationSettingsRecord>;
  insertMailRun(run: Omit<MailRunRecord, "createdAt">): Promise<MailRunRecord>;
  listMailRuns(userId: string, limit?: number): Promise<MailRunRecord[]>;
  upsertGmailAccount(
    account: Omit<GmailAccountRecord, "lastCheckedAt" | "updatedAt">
  ): Promise<GmailAccountRecord>;
  getGmailAccount(userId: string): Promise<GmailAccountRecord | null>;
  markGmailAccountStatus(
    userId: string,
    status: GmailAccountRecord["status"],
    lastError?: string
  ): Promise<void>;
  upsertOAuthTokenMeta(
    meta: Omit<OAuthTokenMetaRecord, "updatedAt">
  ): Promise<OAuthTokenMetaRecord>;
  getOAuthTokenMeta(userId: string): Promise<OAuthTokenMetaRecord | null>;
  insertAuditLog(entry: Omit<AuditLogRecord, "createdAt">): Promise<AuditLogRecord>;
  listAuditLogs(userId: string, limit?: number): Promise<AuditLogRecord[]>;
  upsertCompany(
    entry: Omit<CompanyRecord, "id" | "updatedAt"> & { id?: string }
  ): Promise<CompanyRecord>;
  listCompanies(): Promise<CompanyRecord[]>;
  upsertContactWithSource(
    contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    source?: Omit<ContactSourceRecord, "id" | "contactId" | "discoveredAt">
  ): Promise<ContactRecord>;
  listContacts(userId: string): Promise<(ContactRecord & { sources: ContactSourceRecord[] })[]>;
  updateContactVerification(
    userId: string,
    contactId: string,
    status: ContactVerificationStatus,
    details: Record<string, unknown>
  ): Promise<ContactRecord | null>;
  addSuppression(entry: Omit<SuppressionRecord, "id" | "createdAt">): Promise<SuppressionRecord>;
  listSuppressions(userId: string): Promise<SuppressionRecord[]>;
  removeSuppression(userId: string, email: string): Promise<boolean>;
  insertDiscoveryRun(run: Omit<DiscoveryRunRecord, "createdAt">): Promise<DiscoveryRunRecord>;
  listDiscoveryRuns(userId: string, limit?: number): Promise<DiscoveryRunRecord[]>;
  countSentToday(userId: string, tzOffsetMinutes?: number): Promise<number>;
  hasRecentCompanyOutreach(
    userId: string,
    companyName: string,
    recipientEmail: string,
    cooldownDays?: number
  ): Promise<boolean>;
  upsertEmailCampaign(campaign: EmailCampaignRecord): Promise<EmailCampaignRecord>;
  getTodayEmailCampaign(
    userId: string,
    campaignDate: string
  ): Promise<EmailCampaignRecord | null>;
  getSourceCursors(userId: string): Promise<SourceCursorRecord[]>;
  upsertSourceCursor(cursor: SourceCursorRecord): Promise<SourceCursorRecord>;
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

export function createJobsMailRepository(dataDir: string): IJobsMailRepo {
  const databaseUrl = process.env.JOBS_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new JobsMailStore(dataDir);
    return {
      outboxDir: jsonStore.outboxDir,
      resumesDir: jsonStore.resumesDir,
      async listRoles(userId) {
        return jsonStore.listRoles(userId).map((r) => ({
          ...r,
          pdfBuffer:
            r.resumePath && fs.existsSync(r.resumePath)
              ? fs.readFileSync(r.resumePath)
              : undefined,
        }));
      },
      async saveRoleWithPdf(params) {
        const saved = jsonStore.saveRoleWithPdf(params);
        return {
          ...saved,
          pdfBuffer:
            saved.resumePath && fs.existsSync(saved.resumePath)
              ? fs.readFileSync(saved.resumePath)
              : undefined,
        };
      },
      async updateRole(userId, roleId, patch) {
        return jsonStore.updateRole(userId, roleId, patch);
      },
      async deleteRole(userId, roleId) {
        return jsonStore.deleteRole(userId, roleId);
      },
      async listResumes(userId) {
        return jsonStore.listResumes(userId);
      },
      async getResumeWithBuffer(userId, resumeId) {
        const resRecord = jsonStore.getResumeRecord(userId, resumeId);
        if (!resRecord) return null;
        const details = jsonStore.listResumes(userId).find((r) => r.id === resumeId);
        const pdfBuffer = await loadResumeBlob({
          storageDriver: resRecord.storageDriver,
          storageKey: resRecord.storageKey,
        });
        return {
          resume: resRecord,
          parsedProfile: details?.parsedProfile || null,
          pdfBuffer,
        };
      },
      async saveNormalizedResume(params) {
        const existing = params.resumeId
          ? jsonStore.getResumeRecord(params.userId, params.resumeId)
          : null;
        const resumeId =
          existing?.id ||
          params.resumeId ||
          `res-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const version =
          params.preStored?.version || (existing ? existing.version + 1 : 1);
        const stored = params.preStored
          ? {
              storageDriver: params.preStored.storageDriver,
              storageKey: params.preStored.storageKey,
              pgBuffer: null,
            }
          : await storeResumeBlob({
              hasPostgres: false,
              resumesDir: jsonStore.resumesDir,
              userId: params.userId,
              resumeId,
              version,
              buffer: params.buffer,
            });
        return jsonStore.saveNormalizedResume({
          userId: params.userId,
          resumeId,
          fileName: params.fileName,
          sha256Hash: params.sha256Hash,
          storageDriver: stored.storageDriver,
          storageKey: stored.storageKey,
          sizeBytes: params.buffer.length,
          parsedProfile: params.parsedProfile,
        });
      },
      async verifyParsedProfile(userId, resumeId, patch) {
        return jsonStore.verifyParsedProfile(userId, resumeId, patch);
      },
      async mapRoleToResume(userId, roleId, resumeId) {
        const mapped = jsonStore.mapRoleToResume(userId, roleId, resumeId);
        if (!mapped) return null;
        const resDetails = await this.getResumeWithBuffer(userId, resumeId);
        return {
          mapping: mapped.mapping,
          role: {
            ...mapped.role,
            parsedProfile: resDetails?.parsedProfile || mapped.role.parsedProfile || null,
            pdfBuffer: resDetails?.pdfBuffer,
          },
        };
      },
      async deleteResume(userId, resumeId) {
        const result = jsonStore.deleteResume(userId, resumeId);
        if (result.ok) {
          await removeResumeBlob({
            storageDriver: result.deleted.storageDriver,
            storageKey: result.deleted.storageKey,
          });
        }
        return result;
      },
      async getResumeBufferForRole(userId, roleId) {
        const mappings = jsonStore.listRoleMappings(userId);
        const mapRec = mappings.find((m) => m.roleId === roleId);
        if (mapRec) {
          const item = await this.getResumeWithBuffer(userId, mapRec.resumeId);
          if (item?.pdfBuffer) {
            return {
              fileName: item.resume.fileName,
              buffer: item.pdfBuffer,
            };
          }
        }
        const role = jsonStore.listRoles(userId).find((r) => r.id === roleId);
        if (role?.resumePath && fs.existsSync(role.resumePath)) {
          return {
            fileName: role.resumeFileName,
            buffer: fs.readFileSync(role.resumePath),
          };
        }
        return null;
      },
      async listOpportunities(userId) {
        return jsonStore.listOpportunities(userId);
      },
      async addOpportunities(items) {
        jsonStore.addOpportunities(items);
      },
      async findOpportunity(userId, jobId) {
        return jsonStore.findOpportunity(userId, jobId);
      },
      async updateOpportunity(userId, jobId, patch) {
        return jsonStore.updateOpportunity(userId, jobId, patch);
      },
      async getMailSettings(userId) {
        return jsonStore.getMailSettings(userId);
      },
      async updateMailSettings(userId, patch) {
        return jsonStore.updateMailSettings(userId, patch);
      },
      async insertMailRun(run) {
        return jsonStore.insertMailRun(run);
      },
      async listMailRuns(userId, limit) {
        return jsonStore.listMailRuns(userId, limit);
      },
      async upsertGmailAccount(account) {
        return jsonStore.upsertGmailAccount(account);
      },
      async getGmailAccount(userId) {
        return jsonStore.getGmailAccount(userId);
      },
      async markGmailAccountStatus(userId, status, lastError) {
        jsonStore.markGmailAccountStatus(userId, status, lastError);
      },
      async upsertOAuthTokenMeta(meta) {
        return jsonStore.upsertOAuthTokenMeta(meta);
      },
      async getOAuthTokenMeta(userId) {
        return jsonStore.getOAuthTokenMeta(userId);
      },
      async insertAuditLog(entry) {
        return jsonStore.insertAuditLog(entry);
      },
      async listAuditLogs(userId, limit) {
        return jsonStore.listAuditLogs(userId, limit);
      },
      async upsertCompany(entry) {
        return jsonStore.upsertCompany(entry);
      },
      async listCompanies() {
        return jsonStore.listCompanies();
      },
      async upsertContactWithSource(contact, source) {
        return jsonStore.upsertContactWithSource(contact, source);
      },
      async listContacts(userId) {
        return jsonStore.listContacts(userId);
      },
      async updateContactVerification(userId, contactId, status, details) {
        return jsonStore.updateContactVerification(userId, contactId, status, details);
      },
      async addSuppression(entry) {
        return jsonStore.addSuppression(entry);
      },
      async listSuppressions(userId) {
        return jsonStore.listSuppressions(userId);
      },
      async removeSuppression(userId, email) {
        return jsonStore.removeSuppression(userId, email);
      },
      async insertDiscoveryRun(run) {
        return jsonStore.insertDiscoveryRun(run);
      },
      async listDiscoveryRuns(userId, limit) {
        return jsonStore.listDiscoveryRuns(userId, limit);
      },
      async countSentToday(userId, tzOffsetMinutes) {
        return jsonStore.countSentToday(userId, tzOffsetMinutes);
      },
      async hasRecentCompanyOutreach(userId, companyName, recipientEmail, cooldownDays) {
        return jsonStore.hasRecentCompanyOutreach(
          userId,
          companyName,
          recipientEmail,
          cooldownDays
        );
      },
      async upsertEmailCampaign(campaign) {
        return jsonStore.upsertEmailCampaign(campaign);
      },
      async getTodayEmailCampaign(userId, campaignDate) {
        return jsonStore.getTodayEmailCampaign(userId, campaignDate);
      },
      async getSourceCursors(userId) {
        return jsonStore.getSourceCursors(userId);
      },
      async upsertSourceCursor(cursor) {
        return jsonStore.upsertSourceCursor(cursor);
      },
    };
  }

  const outboxDir = path.join(dataDir, "outbox");
  const resumesDir = path.join(dataDir, "resumes");
  try {
    if (!fs.existsSync(outboxDir)) {
      fs.mkdirSync(outboxDir, { recursive: true });
    }
    if (!fs.existsSync(resumesDir)) {
      fs.mkdirSync(resumesDir, { recursive: true });
    }
  } catch {
    // Vercel serverless filesystem outside /tmp can be read-only when PG/S3 handles blobs
  }

  let safeConn = databaseUrl;
  try {
    const parsedUrl = new URL(databaseUrl);
    if (parsedUrl.searchParams.get("sslmode") === "require") {
      parsedUrl.searchParams.delete("sslmode");
      safeConn = parsedUrl.toString();
    }
  } catch {
    // Keep original connection string
  }
  const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
  const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

  const pool = new Pool({
    connectionString: safeConn,
    ssl: isLocal
      ? false
      : caCert
        ? { rejectUnauthorized: true, ca: caCert }
        : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 1 : 3)),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on("error", () => {});

  async function ensureUserRow(userId: string) {
    await pool.query(
      `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Developer', 'user') ON CONFLICT (id) DO NOTHING`,
      [userId, `${userId}@firebase.local`]
    ).catch(() => undefined);
  }

  let initPromise: Promise<void> | null = null;
  async function ensureSchema() {
    if (process.env.SKIP_RUNTIME_SCHEMA === "true") return;
    if (!initPromise) {
      initPromise = pool
        .query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        password_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS role_profiles (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role_name TEXT NOT NULL,
        keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
        resume_file_name TEXT NOT NULL,
        resume_size_kb INTEGER NOT NULL DEFAULT 0,
        resume_updated_at TEXT NOT NULL,
        pdf_bytes BYTEA,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        PRIMARY KEY (user_id, id)
      );
      CREATE TABLE IF NOT EXISTS internship_opportunities (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        company TEXT NOT NULL,
        location TEXT NOT NULL,
        stipend TEXT NOT NULL,
        source TEXT NOT NULL,
        source_url TEXT NOT NULL,
        matched_role_id TEXT NOT NULL,
        attached_resume_name TEXT NOT NULL,
        match_score INTEGER NOT NULL DEFAULT 80,
        posted_ago TEXT NOT NULL,
        tech_stack JSONB NOT NULL DEFAULT '[]'::jsonb,
        recipient_email TEXT NOT NULL,
        mail_status TEXT NOT NULL DEFAULT 'queued',
        jd_summary TEXT NOT NULL,
        tailored_resume JSONB NOT NULL DEFAULT '{}'::jsonb,
        email_draft JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, id)
      );
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS opportunity_type TEXT NOT NULL DEFAULT 'both';
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS parsed_profile JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS schedule_times JSONB NOT NULL DEFAULT '["09:00"]'::jsonb;
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS daily_quota INTEGER NOT NULL DEFAULT 5;
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS last_auto_slot TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS opportunity_type TEXT NOT NULL DEFAULT 'internship';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS contact_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS batch_label TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS mail_automation_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        schedule_mode TEXT NOT NULL DEFAULT 'global',
        global_schedule_times JSONB NOT NULL DEFAULT '["09:30"]'::jsonb,
        schedule_tz_offset INTEGER NOT NULL DEFAULT -330,
        daily_cap INTEGER NOT NULL DEFAULT 15,
        last_auto_slot TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS mail_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        opportunity_id TEXT NOT NULL,
        role_id TEXT NOT NULL DEFAULT '',
        role_name TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL,
        recipient_email TEXT NOT NULL,
        attached_resume TEXT NOT NULL DEFAULT '',
        trigger_source TEXT NOT NULL DEFAULT 'manual-send',
        status TEXT NOT NULL DEFAULT 'sent',
        delivery_mode TEXT NOT NULL DEFAULT '',
        message_id TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_mail_runs_user_created ON mail_runs (user_id, created_at DESC);
      ALTER TABLE mail_runs ADD COLUMN IF NOT EXISTS gmail_thread_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE mail_runs ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS gmail_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        provider_mode TEXT NOT NULL DEFAULT 'oauth2',
        status TEXT NOT NULL DEFAULT 'active',
        last_error TEXT NOT NULL DEFAULT '',
        last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, email)
      );
      CREATE TABLE IF NOT EXISTS oauth_tokens (
        id TEXT PRIMARY KEY,
        gmail_account_id TEXT NOT NULL REFERENCES gmail_accounts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        vault_cred_id TEXT NOT NULL DEFAULT 'cred-gmail',
        expires_at TIMESTAMPTZ,
        scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL DEFAULT '',
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created ON audit_logs (user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS resumes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        sha256_hash TEXT NOT NULL,
        storage_driver TEXT NOT NULL DEFAULT 'pg',
        storage_key TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        mime_type TEXT NOT NULL DEFAULT 'application/pdf',
        pdf_bytes BYTEA,
        version INTEGER NOT NULL DEFAULT 1,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_resumes_user_created ON resumes (user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS parsed_profiles (
        id TEXT PRIMARY KEY,
        resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        candidate_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        education JSONB NOT NULL DEFAULT '[]'::jsonb,
        skills JSONB NOT NULL DEFAULT '[]'::jsonb,
        experience JSONB NOT NULL DEFAULT '[]'::jsonb,
        projects JSONB NOT NULL DEFAULT '[]'::jsonb,
        github_url TEXT NOT NULL DEFAULT '',
        linkedin_url TEXT NOT NULL DEFAULT '',
        portfolio_url TEXT NOT NULL DEFAULT '',
        raw_summary TEXT NOT NULL DEFAULT '',
        confidence_score INTEGER NOT NULL DEFAULT 0,
        verified_by_user BOOLEAN NOT NULL DEFAULT FALSE,
        verified_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (resume_id)
      );
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS required_skills JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS preferred_experience TEXT NOT NULL DEFAULT 'Fresher / 0-2 yrs';
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS location_pref TEXT NOT NULL DEFAULT 'Any / Remote';
      ALTER TABLE role_profiles ADD COLUMN IF NOT EXISTS work_mode TEXT NOT NULL DEFAULT 'any';
      CREATE TABLE IF NOT EXISTS role_resume_mapping (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL,
        resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE RESTRICT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, role_id),
        FOREIGN KEY (user_id, role_id) REFERENCES role_profiles(user_id, id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        normalized_name TEXT NOT NULL,
        normalized_domain TEXT UNIQUE NOT NULL,
        official_website TEXT NOT NULL DEFAULT '',
        careers_url TEXT NOT NULL DEFAULT '',
        ats_provider TEXT NOT NULL DEFAULT '',
        ats_slug TEXT NOT NULL DEFAULT '',
        etag TEXT NOT NULL DEFAULT '',
        last_modified TEXT NOT NULL DEFAULT '',
        content_hash TEXT NOT NULL DEFAULT '',
        last_checked_at TIMESTAMPTZ,
        next_scan_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        consecutive_unchanged INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS company_id TEXT;
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS ats_provider TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS ats_job_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS canonical_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS job_hash TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS normalized_title TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS work_mode TEXT NOT NULL DEFAULT 'any';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS source_references JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS match_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS opportunity_status TEXT NOT NULL DEFAULT 'active';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS published_at TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS expires_at TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS apply_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS contact_source_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS source_confidence INTEGER NOT NULL DEFAULT 70;
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS eligibility_notes TEXT NOT NULL DEFAULT '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_opp_user_job_hash
        ON internship_opportunities (user_id, job_hash)
        WHERE job_hash <> '';
      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
        opportunity_id TEXT NOT NULL DEFAULT '',
        role_id TEXT NOT NULL DEFAULT '',
        recruiter_name TEXT NOT NULL DEFAULT '',
        designation TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'mailbox_unknown',
        verification_details JSONB NOT NULL DEFAULT '{}'::jsonb,
        verified_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, email)
      );
      CREATE TABLE IF NOT EXISTS contact_sources (
        id TEXT PRIMARY KEY,
        contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        source_url TEXT NOT NULL,
        discovery_method TEXT NOT NULL DEFAULT 'official_careers',
        evidence_snippet TEXT NOT NULL DEFAULT '',
        discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS suppression_list (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        domain TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT 'user_opt_out',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, email)
      );
      CREATE TABLE IF NOT EXISTS discovery_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        trigger_source TEXT NOT NULL DEFAULT 'manual',
        companies_discovered INTEGER NOT NULL DEFAULT 0,
        career_pages_checked INTEGER NOT NULL DEFAULT 0,
        listings_found INTEGER NOT NULL DEFAULT 0,
        active_internships INTEGER NOT NULL DEFAULT 0,
        relevant_matches INTEGER NOT NULL DEFAULT 0,
        duplicates_removed INTEGER NOT NULL DEFAULT 0,
        verified_contacts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed',
        errors JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_discovery_runs_user_created ON discovery_runs (user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS email_campaigns (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        campaign_date TEXT NOT NULL,
        target_count INTEGER NOT NULL DEFAULT 10,
        sent_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        verified_leads_found INTEGER NOT NULL DEFAULT 0,
        companies_researched INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'idle',
        summary_log JSONB NOT NULL DEFAULT '[]'::jsonb,
        last_error TEXT NOT NULL DEFAULT '',
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        UNIQUE (user_id, campaign_date)
      );
      CREATE INDEX IF NOT EXISTS idx_oauth_tokens_account ON oauth_tokens (user_id, gmail_account_id);
      ALTER TABLE mail_automation_settings ADD COLUMN IF NOT EXISTS approval_mode TEXT NOT NULL DEFAULT 'manual';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS contact_checked_at TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS contact_evidence_snippet TEXT NOT NULL DEFAULT '';
      ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS freshness_days INTEGER;
      ALTER TABLE discovery_runs ADD COLUMN IF NOT EXISTS fresh_listings INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE discovery_runs ADD COLUMN IF NOT EXISTS expired_skipped INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE discovery_runs ADD COLUMN IF NOT EXISTS websites_checked INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE discovery_runs ADD COLUMN IF NOT EXISTS source_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE mail_runs ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS source_cursors (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL,
        cursor_value TEXT NOT NULL DEFAULT '0',
        last_scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_listings INTEGER NOT NULL DEFAULT 0,
        last_matches INTEGER NOT NULL DEFAULT 0,
        last_verified_emails INTEGER NOT NULL DEFAULT 0,
        consecutive_empty_runs INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, source_key)
      );
      CREATE TABLE IF NOT EXISTS mail_batches (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL,
        batch_label TEXT NOT NULL DEFAULT '',
        approval_mode TEXT NOT NULL DEFAULT 'manual',
        total_items INTEGER NOT NULL DEFAULT 0,
        approved_items INTEGER NOT NULL DEFAULT 0,
        sent_items INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS email_drafts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        opportunity_id TEXT NOT NULL,
        role_id TEXT NOT NULL DEFAULT '',
        batch_id TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        fact_verified BOOLEAN NOT NULL DEFAULT FALSE,
        approval_status TEXT NOT NULL DEFAULT 'pending',
        ai_model TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS mail_queue (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        opportunity_id TEXT NOT NULL,
        role_id TEXT NOT NULL DEFAULT '',
        idempotency_key TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `)
        .then(() => undefined)
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    return initPromise;
  }

  function mapResumeRow(row: Record<string, unknown>): ResumeRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      fileName: String(row.file_name),
      sha256Hash: String(row.sha256_hash),
      storageDriver: (String(row.storage_driver || "pg") as ResumeRecord["storageDriver"]),
      storageKey: String(row.storage_key || ""),
      sizeBytes: Number(row.size_bytes || 0),
      mimeType: String(row.mime_type || "application/pdf"),
      version: Number(row.version || 1),
      isActive: Boolean(row.is_active ?? true),
      createdAt: row.created_at
        ? new Date(row.created_at as string | Date).toISOString()
        : new Date().toISOString(),
      updatedAt: row.updated_at
        ? new Date(row.updated_at as string | Date).toISOString()
        : new Date().toISOString(),
    };
  }

  function mapParsedProfileRow(row: Record<string, unknown>): ParsedProfileRecord {
    return {
      id: String(row.id),
      resumeId: String(row.resume_id),
      userId: String(row.user_id),
      candidateName: String(row.candidate_name || ""),
      email: String(row.email || ""),
      phone: String(row.phone || ""),
      education: Array.isArray(row.education) ? (row.education as string[]) : [],
      skills: Array.isArray(row.skills) ? (row.skills as string[]) : [],
      experience: Array.isArray(row.experience) ? (row.experience as string[]) : [],
      projects: Array.isArray(row.projects)
        ? (row.projects as StructuredResumeProfile["projects"])
        : [],
      githubUrl: String(row.github_url || ""),
      linkedinUrl: String(row.linkedin_url || ""),
      portfolioUrl: String(row.portfolio_url || ""),
      rawSummary: String(row.raw_summary || ""),
      confidenceScore: Number(row.confidence_score || 0),
      verifiedByUser: Boolean(row.verified_by_user),
      verifiedAt: row.verified_at
        ? new Date(row.verified_at as string | Date).toISOString()
        : null,
      updatedAt: row.updated_at
        ? new Date(row.updated_at as string | Date).toISOString()
        : new Date().toISOString(),
    };
  }

  function mapRoleRow(row: Record<string, unknown>): RoleWithBuffer {
    const keywords = Array.isArray(row.keywords) ? (row.keywords as string[]) : [];
    const reqSkills =
      Array.isArray(row.required_skills) && (row.required_skills as string[]).length > 0
        ? (row.required_skills as string[])
        : keywords;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      roleName: String(row.role_name),
      keywords,
      requiredSkills: reqSkills,
      resumeFileName: String(row.resume_file_name),
      resumeSizeKb: Number(row.resume_size_kb),
      resumeUpdatedAt: String(row.resume_updated_at),
      resumePath: "",
      enabled: Boolean(row.enabled),
      opportunityType: (String(row.opportunity_type || "both") as OpportunityType),
      preferredExperience: String(row.preferred_experience || "Fresher / 0-2 yrs"),
      locationPref: String(row.location_pref || "Any / Remote"),
      workMode: (String(row.work_mode || "any") as WorkMode),
      scheduleTimes: Array.isArray(row.schedule_times)
        ? (row.schedule_times as string[])
        : ["09:30"],
      dailyQuota: Number(row.daily_quota ?? 5),
      lastAutoSlot: String(row.last_auto_slot || ""),
      mappedResumeId: row.mapped_resume_id ? String(row.mapped_resume_id) : "",
      pdfBuffer: Buffer.isBuffer(row.pdf_bytes) ? row.pdf_bytes : undefined,
    };
  }

  function mapOppRow(row: Record<string, unknown>): OpportunityRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      role: String(row.role),
      company: String(row.company),
      location: String(row.location),
      stipend: String(row.stipend),
      source: row.source as OpportunityRecord["source"],
      sourceUrl: String(row.source_url),
      matchedRoleId: String(row.matched_role_id),
      attachedResumeName: String(row.attached_resume_name),
      matchScore: Number(row.match_score),
      postedAgo: String(row.posted_ago),
      techStack: (row.tech_stack as string[]) || [],
      recipientEmail: String(row.recipient_email),
      mailStatus: row.mail_status as OpportunityRecord["mailStatus"],
      jdSummary: String(row.jd_summary),
      opportunityType: (String(row.opportunity_type || "internship") as OpportunityRecord["opportunityType"]),
      contactName: String(row.contact_name || ""),
      verificationStatus: (String(row.verification_status || "unverified") as OpportunityRecord["verificationStatus"]),
      batchLabel: String(row.batch_label || ""),
      companyId: row.company_id ? String(row.company_id) : "",
      atsProvider: String(row.ats_provider || ""),
      atsJobId: String(row.ats_job_id || ""),
      canonicalUrl: String(row.canonical_url || row.source_url || ""),
      jobHash: String(row.job_hash || ""),
      normalizedTitle: String(row.normalized_title || ""),
      workMode: (String(row.work_mode || "any") as WorkMode),
      sourceReferences: Array.isArray(row.source_references)
        ? (row.source_references as OpportunityRecord["sourceReferences"])
        : [],
      matchBreakdown:
        row.match_breakdown && Object.keys(row.match_breakdown as object).length > 0
          ? (row.match_breakdown as MatchBreakdown)
          : undefined,
      opportunityStatus: (String(row.opportunity_status || "active") as OpportunityRecord["opportunityStatus"]),
      publishedAt: String(row.published_at || ""),
      expiresAt: String(row.expires_at || ""),
      applyUrl: String(row.apply_url || row.source_url || ""),
      contactSourceUrl: String(row.contact_source_url || ""),
      contactCheckedAt: String(row.contact_checked_at || ""),
      contactEvidenceSnippet: String(row.contact_evidence_snippet || ""),
      freshnessDays: typeof row.freshness_days === "number" ? row.freshness_days : null,
      sourceConfidence: Number(row.source_confidence ?? 70),
      eligibilityNotes: String(row.eligibility_notes || ""),
      tailoredResume: row.tailored_resume as OpportunityRecord["tailoredResume"],
      emailDraft: row.email_draft as OpportunityRecord["emailDraft"],
    };
  }

  return {
    outboxDir,
    resumesDir,
    async listRoles(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT rp.*, m.resume_id AS mapped_resume_id,
                r.file_name AS mapped_file_name, r.size_bytes AS mapped_size_bytes,
                pp.id AS pp_id, pp.candidate_name, pp.email AS pp_email, pp.phone AS pp_phone,
                pp.education, pp.skills, pp.experience, pp.projects,
                pp.github_url, pp.linkedin_url, pp.portfolio_url,
                pp.raw_summary, pp.confidence_score, pp.verified_by_user, pp.verified_at,
                pp.updated_at AS pp_updated_at
         FROM role_profiles rp
         LEFT JOIN role_resume_mapping m
           ON m.user_id = rp.user_id AND m.role_id = rp.id
         LEFT JOIN resumes r
           ON r.id = m.resume_id AND r.user_id = rp.user_id
         LEFT JOIN parsed_profiles pp
           ON pp.resume_id = m.resume_id AND pp.user_id = rp.user_id
         WHERE rp.user_id = $1
         ORDER BY rp.id`,
        [userId]
      );
      return res.rows.map((row) => {
        const base = mapRoleRow(row);
        if (row.mapped_file_name) {
          base.resumeFileName = String(row.mapped_file_name);
        }
        if (row.mapped_size_bytes) {
          base.resumeSizeKb = Math.max(1, Math.round(Number(row.mapped_size_bytes) / 1024));
        }
        if (row.pp_id) {
          base.parsedProfile = {
            id: String(row.pp_id),
            resumeId: String(row.mapped_resume_id),
            userId,
            candidateName: String(row.candidate_name || ""),
            email: String(row.pp_email || ""),
            phone: String(row.pp_phone || ""),
            education: Array.isArray(row.education) ? (row.education as string[]) : [],
            skills: Array.isArray(row.skills) ? (row.skills as string[]) : [],
            experience: Array.isArray(row.experience) ? (row.experience as string[]) : [],
            projects: Array.isArray(row.projects)
              ? (row.projects as StructuredResumeProfile["projects"])
              : [],
            githubUrl: String(row.github_url || ""),
            linkedinUrl: String(row.linkedin_url || ""),
            portfolioUrl: String(row.portfolio_url || ""),
            rawSummary: String(row.raw_summary || ""),
            confidenceScore: Number(row.confidence_score || 0),
            verifiedByUser: Boolean(row.verified_by_user),
            verifiedAt: row.verified_at
              ? new Date(row.verified_at as string | Date).toISOString()
              : null,
            updatedAt: row.pp_updated_at
              ? new Date(row.pp_updated_at as string | Date).toISOString()
              : new Date().toISOString(),
          };
        }
        return base;
      });
    },
    async saveRoleWithPdf(params) {
      await ensureSchema();
      await ensureUserRow(params.userId);
      const id = params.roleId || `role-${Date.now()}`;
      const buf = params.pdfBase64
        ? Buffer.from(
            params.pdfBase64.replace(/^data:application\/pdf;base64,/, ""),
            "base64"
          )
        : buildMinimalPdfBuffer(`Cadence Resume - ${params.roleName}`);
      const sizeKb = Math.max(1, Math.round(buf.length / 1024));
      const updatedAt = "Uploaded just now";
      const oppType = params.opportunityType || "both";
      const prefExp = params.preferredExperience || "Fresher / 0-2 yrs";
      const locPref = params.locationPref || "Any / Remote";
      const workMode = params.workMode || "any";
      const dailyQuota = params.dailyQuota ?? 5;
      const scheduleTimes = params.scheduleTimes || ["09:30"];

      await pool.query(
        `INSERT INTO role_profiles (
          id, user_id, role_name, keywords, required_skills, resume_file_name, resume_size_kb,
          resume_updated_at, pdf_bytes, enabled, opportunity_type, preferred_experience,
          location_pref, work_mode, daily_quota, schedule_times
        ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,TRUE,$10,$11,$12,$13,$14,$15::jsonb)
        ON CONFLICT (user_id, id) DO UPDATE SET
          role_name = EXCLUDED.role_name,
          keywords = EXCLUDED.keywords,
          required_skills = EXCLUDED.required_skills,
          resume_file_name = EXCLUDED.resume_file_name,
          resume_size_kb = EXCLUDED.resume_size_kb,
          resume_updated_at = EXCLUDED.resume_updated_at,
          pdf_bytes = EXCLUDED.pdf_bytes,
          opportunity_type = EXCLUDED.opportunity_type,
          preferred_experience = EXCLUDED.preferred_experience,
          location_pref = EXCLUDED.location_pref,
          work_mode = EXCLUDED.work_mode,
          daily_quota = EXCLUDED.daily_quota,
          schedule_times = EXCLUDED.schedule_times`,
        [
          id,
          params.userId,
          params.roleName,
          JSON.stringify(params.keywords),
          JSON.stringify(params.keywords),
          params.resumeFileName,
          sizeKb,
          updatedAt,
          buf,
          oppType,
          prefExp,
          locPref,
          workMode,
          dailyQuota,
          JSON.stringify(scheduleTimes),
        ]
      );
      return {
        id,
        userId: params.userId,
        roleName: params.roleName,
        keywords: params.keywords,
        requiredSkills: params.keywords,
        resumeFileName: params.resumeFileName,
        resumeSizeKb: sizeKb,
        resumeUpdatedAt: updatedAt,
        resumePath: "",
        enabled: true,
        opportunityType: oppType,
        preferredExperience: prefExp,
        locationPref: locPref,
        workMode,
        dailyQuota,
        scheduleTimes,
        pdfBuffer: buf,
      };
    },
    async updateRole(userId, roleId, patch) {
      await ensureSchema();
      const existing = (await this.listRoles(userId)).find((r) => r.id === roleId);
      if (!existing) return null;
      const merged = {
        ...existing,
        ...patch,
        ...(patch.requiredSkills ? { keywords: patch.requiredSkills } : {}),
        ...(patch.keywords && !patch.requiredSkills
          ? { requiredSkills: patch.keywords }
          : {}),
      };
      await pool.query(
        `UPDATE role_profiles
         SET role_name = $3,
             enabled = $4,
             keywords = $5::jsonb,
             required_skills = $5::jsonb,
             opportunity_type = $6,
             preferred_experience = $7,
             location_pref = $8,
             work_mode = $9,
             daily_quota = $10,
             schedule_times = $11::jsonb
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          roleId,
          merged.roleName,
          merged.enabled,
          JSON.stringify(merged.keywords),
          merged.opportunityType || "both",
          merged.preferredExperience || "Fresher / 0-2 yrs",
          merged.locationPref || "Any / Remote",
          merged.workMode || "any",
          merged.dailyQuota ?? 5,
          JSON.stringify(merged.scheduleTimes || ["09:30"]),
        ]
      );
      return merged;
    },
    async deleteRole(userId, roleId) {
      await ensureSchema();
      const res = await pool.query(
        `DELETE FROM role_profiles WHERE user_id = $1 AND id = $2`,
        [userId, roleId]
      );
      return (res.rowCount || 0) > 0;
    },
    async listResumes(userId) {
      await ensureSchema();
      const [resRows, profRows, mapRows] = await Promise.all([
        pool.query(
          `SELECT id, user_id, file_name, sha256_hash, storage_driver, storage_key,
                  size_bytes, mime_type, version, is_active, created_at, updated_at
           FROM resumes WHERE user_id = $1 ORDER BY created_at DESC`,
          [userId]
        ),
        pool.query(`SELECT * FROM parsed_profiles WHERE user_id = $1`, [userId]),
        pool.query(
          `SELECT role_id, resume_id FROM role_resume_mapping WHERE user_id = $1`,
          [userId]
        ),
      ]);
      const profiles = profRows.rows.map(mapParsedProfileRow);
      return resRows.rows.map((row) => {
        const rec = mapResumeRow(row);
        return {
          ...rec,
          parsedProfile: profiles.find((p) => p.resumeId === rec.id) || null,
          mappedRoleIds: mapRows.rows
            .filter((m) => String(m.resume_id) === rec.id)
            .map((m) => String(m.role_id)),
        };
      });
    },
    async getResumeWithBuffer(userId, resumeId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM resumes WHERE user_id = $1 AND id = $2 LIMIT 1`,
        [userId, resumeId]
      );
      const row = res.rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      const resume = mapResumeRow(row);
      const profRes = await pool.query(
        `SELECT * FROM parsed_profiles WHERE user_id = $1 AND resume_id = $2 LIMIT 1`,
        [userId, resumeId]
      );
      const parsedProfile = profRes.rows[0]
        ? mapParsedProfileRow(profRes.rows[0] as Record<string, unknown>)
        : null;
      const pdfBuffer = await loadResumeBlob({
        storageDriver: resume.storageDriver,
        storageKey: resume.storageKey,
        pgBuffer: Buffer.isBuffer(row.pdf_bytes) ? row.pdf_bytes : null,
      });
      return { resume, parsedProfile, pdfBuffer };
    },
    async saveNormalizedResume(params) {
      await ensureSchema();
      await ensureUserRow(params.userId);
      let existingVersion = 0;
      const targetId =
        params.resumeId ||
        `res-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      if (params.resumeId) {
        const ex = await pool.query(
          `SELECT version FROM resumes WHERE user_id = $1 AND id = $2 LIMIT 1`,
          [params.userId, targetId]
        );
        if (ex.rows[0]) {
          existingVersion = Number(ex.rows[0].version || 1);
        }
      }
      const nextVersion =
        params.preStored?.version || (existingVersion > 0 ? existingVersion + 1 : 1);
      const stored = params.preStored
        ? {
            storageDriver: params.preStored.storageDriver,
            storageKey: params.preStored.storageKey,
            pgBuffer: null,
          }
        : await storeResumeBlob({
            hasPostgres: true,
            resumesDir,
            userId: params.userId,
            resumeId: targetId,
            version: nextVersion,
            buffer: params.buffer,
          });

      const resUpsert = await pool.query(
        `INSERT INTO resumes (
          id, user_id, file_name, sha256_hash, storage_driver, storage_key,
          size_bytes, mime_type, pdf_bytes, version, is_active, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,'application/pdf',$8,$9,TRUE,NOW())
        ON CONFLICT (id) DO UPDATE SET
          file_name = EXCLUDED.file_name,
          sha256_hash = EXCLUDED.sha256_hash,
          storage_driver = EXCLUDED.storage_driver,
          storage_key = EXCLUDED.storage_key,
          size_bytes = EXCLUDED.size_bytes,
          pdf_bytes = EXCLUDED.pdf_bytes,
          version = EXCLUDED.version,
          is_active = TRUE,
          updated_at = NOW()
        WHERE resumes.user_id = EXCLUDED.user_id
        RETURNING *`,
        [
          targetId,
          params.userId,
          params.fileName,
          params.sha256Hash,
          stored.storageDriver,
          stored.storageKey,
          params.buffer.length,
          stored.pgBuffer,
          nextVersion,
        ]
      );
      if (resUpsert.rows.length === 0) {
        throw new Error("Resume ID conflict under another account");
      }

      const p = params.parsedProfile;
      const profId = `prof-${targetId}`;
      const profUpsert = await pool.query(
        `INSERT INTO parsed_profiles (
          id, resume_id, user_id, candidate_name, email, phone, education, skills,
          experience, projects, github_url, linkedin_url, portfolio_url, raw_summary,
          confidence_score, verified_by_user, verified_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,FALSE,NULL,NOW())
        ON CONFLICT (resume_id) DO UPDATE SET
          candidate_name = EXCLUDED.candidate_name,
          email = EXCLUDED.email,
          phone = EXCLUDED.phone,
          education = EXCLUDED.education,
          skills = EXCLUDED.skills,
          experience = EXCLUDED.experience,
          projects = EXCLUDED.projects,
          github_url = EXCLUDED.github_url,
          linkedin_url = EXCLUDED.linkedin_url,
          portfolio_url = EXCLUDED.portfolio_url,
          raw_summary = EXCLUDED.raw_summary,
          confidence_score = EXCLUDED.confidence_score,
          verified_by_user = FALSE,
          verified_at = NULL,
          updated_at = NOW()
        RETURNING *`,
        [
          profId,
          targetId,
          params.userId,
          p.candidateName,
          p.email,
          p.phone,
          JSON.stringify(p.education),
          JSON.stringify(p.skills),
          JSON.stringify(p.experience),
          JSON.stringify(p.projects),
          p.githubUrl,
          p.linkedinUrl,
          p.portfolioUrl,
          p.rawSummary,
          p.confidenceScore,
        ]
      );
      return {
        resume: mapResumeRow(resUpsert.rows[0] as Record<string, unknown>),
        parsedProfile: mapParsedProfileRow(profUpsert.rows[0] as Record<string, unknown>),
      };
    },
    async verifyParsedProfile(userId, resumeId, patch) {
      await ensureSchema();
      const cur = await pool.query(
        `SELECT * FROM parsed_profiles WHERE user_id = $1 AND resume_id = $2 LIMIT 1`,
        [userId, resumeId]
      );
      if (cur.rows.length === 0) return null;
      const prev = mapParsedProfileRow(cur.rows[0] as Record<string, unknown>);
      const verified = patch.verifiedByUser ?? true;
      const next = { ...prev, ...patch, verifiedByUser: verified };
      const upd = await pool.query(
        `UPDATE parsed_profiles
         SET candidate_name = $3,
             email = $4,
             phone = $5,
             education = $6::jsonb,
             skills = $7::jsonb,
             experience = $8::jsonb,
             projects = $9::jsonb,
             github_url = $10,
             linkedin_url = $11,
             portfolio_url = $12,
             raw_summary = $13,
             confidence_score = $14,
             verified_by_user = $15,
             verified_at = CASE WHEN $15 THEN NOW() ELSE verified_at END,
             updated_at = NOW()
         WHERE user_id = $1 AND resume_id = $2
         RETURNING *`,
        [
          userId,
          resumeId,
          next.candidateName,
          next.email,
          next.phone,
          JSON.stringify(next.education),
          JSON.stringify(next.skills),
          JSON.stringify(next.experience),
          JSON.stringify(next.projects),
          next.githubUrl,
          next.linkedinUrl,
          next.portfolioUrl,
          next.rawSummary,
          next.confidenceScore,
          verified,
        ]
      );
      return upd.rows[0]
        ? mapParsedProfileRow(upd.rows[0] as Record<string, unknown>)
        : null;
    },
    async mapRoleToResume(userId, roleId, resumeId) {
      await ensureSchema();
      const [roleRes, resumeDetails] = await Promise.all([
        pool.query(`SELECT * FROM role_profiles WHERE user_id = $1 AND id = $2 LIMIT 1`, [
          userId,
          roleId,
        ]),
        this.getResumeWithBuffer(userId, resumeId),
      ]);
      if (roleRes.rows.length === 0 || !resumeDetails) return null;

      const mapId = `map-${roleId}`;
      const sizeKb = Math.max(1, Math.round(resumeDetails.resume.sizeBytes / 1024));
      const updatedLabel = `v${resumeDetails.resume.version} mapped`;

      const mapUpsert = await pool.query(
        `INSERT INTO role_resume_mapping (id, user_id, role_id, resume_id, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (user_id, role_id) DO UPDATE SET
           resume_id = EXCLUDED.resume_id,
           updated_at = NOW()
         RETURNING *`,
        [mapId, userId, roleId, resumeId]
      );
      await pool.query(
        `UPDATE role_profiles
         SET resume_file_name = $3, resume_size_kb = $4, resume_updated_at = $5
         WHERE user_id = $1 AND id = $2`,
        [userId, roleId, resumeDetails.resume.fileName, sizeKb, updatedLabel]
      );
      await pool.query(
        `UPDATE internship_opportunities
         SET attached_resume_name = $3
         WHERE user_id = $1 AND matched_role_id = $2`,
        [userId, roleId, resumeDetails.resume.fileName]
      );
      const mr = mapUpsert.rows[0] as Record<string, unknown>;
      const refreshedRole = (await this.listRoles(userId)).find((r) => r.id === roleId);
      return {
        mapping: {
          id: String(mr.id),
          userId: String(mr.user_id),
          roleId: String(mr.role_id),
          resumeId: String(mr.resume_id),
          createdAt: new Date(mr.created_at as string | Date).toISOString(),
          updatedAt: new Date(mr.updated_at as string | Date).toISOString(),
        },
        role: {
          ...(refreshedRole || mapRoleRow(roleRes.rows[0] as Record<string, unknown>)),
          pdfBuffer: resumeDetails.pdfBuffer,
        },
      };
    },
    async deleteResume(userId, resumeId) {
      await ensureSchema();
      const targetRes = await pool.query(
        `SELECT * FROM resumes WHERE user_id = $1 AND id = $2 LIMIT 1`,
        [userId, resumeId]
      );
      if (targetRes.rows.length === 0) {
        return { ok: false, error: "Resume not found" };
      }
      const mapped = await pool.query(
        `SELECT role_id FROM role_resume_mapping WHERE user_id = $1 AND resume_id = $2 LIMIT 1`,
        [userId, resumeId]
      );
      if (mapped.rows.length > 0) {
        return {
          ok: false,
          conflict: true,
          error:
            "Resume is currently mapped to active role(s). Remap or delete the role first.",
        };
      }
      const deleted = mapResumeRow(targetRes.rows[0] as Record<string, unknown>);
      try {
        await pool.query(`DELETE FROM resumes WHERE user_id = $1 AND id = $2`, [
          userId,
          resumeId,
        ]);
      } catch {
        return {
          ok: false,
          conflict: true,
          error:
            "Resume is currently mapped to active role(s). Remap or delete the role first.",
        };
      }
      void removeResumeBlob({
        storageDriver: deleted.storageDriver,
        storageKey: deleted.storageKey,
      });
      return { ok: true, deleted };
    },
    async getResumeBufferForRole(userId, roleId) {
      await ensureSchema();
      const mapRes = await pool.query(
        `SELECT resume_id FROM role_resume_mapping WHERE user_id = $1 AND role_id = $2 LIMIT 1`,
        [userId, roleId]
      );
      if (mapRes.rows[0]?.resume_id) {
        const resItem = await this.getResumeWithBuffer(
          userId,
          String(mapRes.rows[0].resume_id)
        );
        if (resItem?.pdfBuffer) {
          return {
            fileName: resItem.resume.fileName,
            buffer: resItem.pdfBuffer,
          };
        }
      }
      const roleRes = await pool.query(
        `SELECT resume_file_name, pdf_bytes FROM role_profiles WHERE user_id = $1 AND id = $2 LIMIT 1`,
        [userId, roleId]
      );
      const rRow = roleRes.rows[0] as Record<string, unknown> | undefined;
      if (rRow && Buffer.isBuffer(rRow.pdf_bytes)) {
        return {
          fileName: String(rRow.resume_file_name),
          buffer: rRow.pdf_bytes,
        };
      }
      return null;
    },
    async listOpportunities(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM internship_opportunities WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return res.rows.map(mapOppRow);
    },
    async addOpportunities(items) {
      await ensureSchema();
      for (const o of items) {
        await ensureUserRow(o.userId);
        await pool.query(
          `INSERT INTO internship_opportunities (
            id, user_id, role, company, location, stipend, source, source_url,
            matched_role_id, attached_resume_name, match_score, posted_ago,
            tech_stack, recipient_email, mail_status, jd_summary,
            opportunity_type, contact_name, verification_status, batch_label,
            company_id, ats_provider, ats_job_id, canonical_url, job_hash,
            normalized_title, work_mode, source_references, match_breakdown,
            opportunity_status, published_at, expires_at, apply_url,
            contact_source_url, contact_checked_at, contact_evidence_snippet, freshness_days,
            source_confidence, eligibility_notes,
            tailored_resume, email_draft
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,
            $17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28::jsonb,$29::jsonb,
            $30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40::jsonb,$41::jsonb
          )
          ON CONFLICT DO NOTHING`,
          [
            o.id,
            o.userId,
            o.role,
            o.company,
            o.location,
            o.stipend,
            o.source,
            o.sourceUrl,
            o.matchedRoleId,
            o.attachedResumeName,
            o.matchScore,
            o.postedAgo,
            JSON.stringify(o.techStack),
            o.recipientEmail,
            o.mailStatus,
            o.jdSummary,
            o.opportunityType || "internship",
            o.contactName || "",
            o.verificationStatus || "unverified",
            o.batchLabel || "",
            o.companyId || "",
            o.atsProvider || "",
            o.atsJobId || "",
            o.canonicalUrl || o.sourceUrl,
            o.jobHash || "",
            o.normalizedTitle || "",
            o.workMode || "any",
            JSON.stringify(o.sourceReferences || []),
            JSON.stringify(o.matchBreakdown || {}),
            o.opportunityStatus || "active",
            o.publishedAt || "",
            o.expiresAt || "",
            o.applyUrl || o.sourceUrl,
            o.contactSourceUrl || "",
            o.contactCheckedAt || "",
            o.contactEvidenceSnippet || "",
            o.freshnessDays ?? null,
            o.sourceConfidence ?? 70,
            o.eligibilityNotes || "",
            JSON.stringify(o.tailoredResume),
            JSON.stringify(o.emailDraft),
          ]
        );
      }
    },
    async findOpportunity(userId, jobId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM internship_opportunities WHERE user_id = $1 AND id = $2`,
        [userId, jobId]
      );
      return res.rows[0] ? mapOppRow(res.rows[0]) : undefined;
    },
    async updateOpportunity(userId, jobId, patch) {
      await ensureSchema();
      const existing = await this.findOpportunity(userId, jobId);
      if (!existing) return null;
      const merged = { ...existing, ...patch };
      await pool.query(
        `UPDATE internship_opportunities SET
          matched_role_id = $3,
          attached_resume_name = $4,
          mail_status = $5,
          email_draft = $6::jsonb,
          recipient_email = $7,
          contact_name = $8,
          verification_status = $9,
          contact_source_url = $10,
          contact_checked_at = $11,
          contact_evidence_snippet = $12
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          jobId,
          merged.matchedRoleId,
          merged.attachedResumeName,
          merged.mailStatus,
          JSON.stringify(merged.emailDraft),
          merged.recipientEmail,
          merged.contactName || "",
          merged.verificationStatus || "unverified",
          merged.contactSourceUrl || "",
          merged.contactCheckedAt || "",
          merged.contactEvidenceSnippet || "",
        ]
      );
      return merged;
    },
    async getMailSettings(userId) {
      await ensureSchema();
      await ensureUserRow(userId);
      const res = await pool.query(
        `SELECT * FROM mail_automation_settings WHERE user_id = $1`,
        [userId]
      );
      const r = res.rows[0] as Record<string, unknown> | undefined;
      if (!r) {
        return {
          userId,
          enabled: false,
          approvalMode: "manual",
          scheduleMode: "global",
          globalScheduleTimes: ["09:30"],
          scheduleTzOffset: -330,
          dailyCap: 15,
          lastAutoSlot: "",
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        userId: String(r.user_id),
        enabled: Boolean(r.enabled),
        approvalMode:
          r.approval_mode === "auto" || r.approval_mode === "pause"
            ? r.approval_mode
            : "manual",
        scheduleMode: r.schedule_mode === "per-role" ? "per-role" : "global",
        globalScheduleTimes: Array.isArray(r.global_schedule_times)
          ? (r.global_schedule_times as string[])
          : ["09:30"],
        scheduleTzOffset: Number(r.schedule_tz_offset ?? -330),
        dailyCap: Number(r.daily_cap ?? 15),
        lastAutoSlot: String(r.last_auto_slot || ""),
        updatedAt: r.updated_at
          ? new Date(r.updated_at as string | Date).toISOString()
          : new Date().toISOString(),
      };
    },
    async updateMailSettings(userId, patch) {
      await ensureSchema();
      await ensureUserRow(userId);
      const current = await this.getMailSettings(userId);
      const merged: MailAutomationSettingsRecord = {
        ...current,
        ...patch,
        userId,
        updatedAt: new Date().toISOString(),
      };
      await pool.query(
        `INSERT INTO mail_automation_settings (
          user_id, enabled, approval_mode, schedule_mode, global_schedule_times,
          schedule_tz_offset, daily_cap, last_auto_slot, updated_at
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          approval_mode = EXCLUDED.approval_mode,
          schedule_mode = EXCLUDED.schedule_mode,
          global_schedule_times = EXCLUDED.global_schedule_times,
          schedule_tz_offset = EXCLUDED.schedule_tz_offset,
          daily_cap = EXCLUDED.daily_cap,
          last_auto_slot = EXCLUDED.last_auto_slot,
          updated_at = NOW()`,
        [
          userId,
          merged.enabled,
          merged.approvalMode || "manual",
          merged.scheduleMode,
          JSON.stringify(merged.globalScheduleTimes),
          merged.scheduleTzOffset,
          merged.dailyCap,
          merged.lastAutoSlot,
        ]
      );
      return merged;
    },
    async insertMailRun(run) {
      await ensureSchema();
      await ensureUserRow(run.userId);
      const res = await pool.query(
        `INSERT INTO mail_runs (
          id, user_id, opportunity_id, role_id, role_name, company,
          recipient_email, attached_resume, trigger_source, status,
          delivery_mode, message_id, gmail_thread_id, retry_count, error_message
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        RETURNING created_at`,
        [
          run.id,
          run.userId,
          run.opportunityId,
          run.roleId,
          run.roleName,
          run.company,
          run.recipientEmail,
          run.attachedResume,
          run.triggerSource,
          run.status,
          run.deliveryMode,
          run.messageId,
          run.gmailThreadId || "",
          run.retryCount ?? 0,
          run.errorMessage,
        ]
      );
      const createdAt = res.rows[0]?.created_at
        ? new Date(res.rows[0].created_at as string | Date).toISOString()
        : new Date().toISOString();
      return { ...run, createdAt };
    },
    async listMailRuns(userId, limit = 30) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM mail_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [userId, Math.max(1, Math.min(100, limit))]
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        opportunityId: String(r.opportunity_id),
        roleId: String(r.role_id || ""),
        roleName: String(r.role_name || ""),
        company: String(r.company || ""),
        recipientEmail: String(r.recipient_email || ""),
        attachedResume: String(r.attached_resume || ""),
        triggerSource: r.trigger_source as MailRunRecord["triggerSource"],
        status: r.status as MailRunRecord["status"],
        deliveryMode: String(r.delivery_mode || ""),
        messageId: String(r.message_id || ""),
        gmailThreadId: String(r.gmail_thread_id || ""),
        retryCount: Number(r.retry_count ?? 0),
        errorMessage: String(r.error_message || ""),
        createdAt: r.created_at
          ? new Date(r.created_at as string | Date).toISOString()
          : new Date().toISOString(),
      }));
    },
    async upsertGmailAccount(account) {
      await ensureSchema();
      await ensureUserRow(account.userId);
      const res = await pool.query(
        `INSERT INTO gmail_accounts (
          id, user_id, email, provider_mode, status, last_error, last_checked_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())
        ON CONFLICT (user_id, email) DO UPDATE SET
          provider_mode = EXCLUDED.provider_mode,
          status = EXCLUDED.status,
          last_error = EXCLUDED.last_error,
          last_checked_at = NOW(),
          updated_at = NOW()
        RETURNING *`,
        [
          account.id,
          account.userId,
          account.email,
          account.providerMode,
          account.status,
          account.lastError || "",
        ]
      );
      const r = res.rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        email: String(r.email),
        providerMode:
          r.provider_mode === "smtp_adapter" ? "smtp_adapter" : "oauth2",
        status: r.status as GmailAccountRecord["status"],
        lastError: String(r.last_error || ""),
        lastCheckedAt: new Date(r.last_checked_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async getGmailAccount(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM gmail_accounts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`,
        [userId]
      );
      const r = res.rows[0] as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        email: String(r.email),
        providerMode:
          r.provider_mode === "smtp_adapter" ? "smtp_adapter" : "oauth2",
        status: r.status as GmailAccountRecord["status"],
        lastError: String(r.last_error || ""),
        lastCheckedAt: new Date(r.last_checked_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async markGmailAccountStatus(userId, status, lastError = "") {
      await ensureSchema();
      await pool.query(
        `UPDATE gmail_accounts SET status = $2, last_error = $3, last_checked_at = NOW(), updated_at = NOW() WHERE user_id = $1`,
        [userId, status, lastError]
      );
    },
    async upsertOAuthTokenMeta(meta) {
      await ensureSchema();
      await ensureUserRow(meta.userId);
      const res = await pool.query(
        `INSERT INTO oauth_tokens (
          id, gmail_account_id, user_id, vault_cred_id, expires_at, scopes, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
        ON CONFLICT (id) DO UPDATE SET
          expires_at = EXCLUDED.expires_at,
          scopes = EXCLUDED.scopes,
          updated_at = NOW()
        RETURNING *`,
        [
          meta.id,
          meta.gmailAccountId,
          meta.userId,
          meta.vaultCredId,
          meta.expiresAt ? new Date(meta.expiresAt) : null,
          JSON.stringify(meta.scopes || []),
        ]
      );
      const r = res.rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        gmailAccountId: String(r.gmail_account_id),
        userId: String(r.user_id),
        vaultCredId: String(r.vault_cred_id),
        expiresAt: r.expires_at
          ? new Date(r.expires_at as string | Date).toISOString()
          : null,
        scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : [],
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async getOAuthTokenMeta(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM oauth_tokens WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`,
        [userId]
      );
      const r = res.rows[0] as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        id: String(r.id),
        gmailAccountId: String(r.gmail_account_id),
        userId: String(r.user_id),
        vaultCredId: String(r.vault_cred_id),
        expiresAt: r.expires_at
          ? new Date(r.expires_at as string | Date).toISOString()
          : null,
        scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : [],
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async insertAuditLog(entry) {
      await ensureSchema();
      await ensureUserRow(entry.userId);
      const res = await pool.query(
        `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb)
         RETURNING created_at`,
        [
          entry.id,
          entry.userId,
          entry.action,
          entry.entityType,
          entry.entityId || "",
          JSON.stringify(entry.details || {}),
        ]
      );
      const createdAt = res.rows[0]?.created_at
        ? new Date(res.rows[0].created_at as string | Date).toISOString()
        : new Date().toISOString();
      return { ...entry, createdAt };
    },
    async listAuditLogs(userId, limit = 50) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [userId, Math.max(1, Math.min(100, limit))]
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id || ""),
        details: (r.details as Record<string, unknown>) || {},
        createdAt: r.created_at
          ? new Date(r.created_at as string | Date).toISOString()
          : new Date().toISOString(),
      }));
    },
    async upsertCompany(entry) {
      await ensureSchema();
      const id = entry.id || `comp-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const res = await pool.query(
        `INSERT INTO companies (
          id, normalized_name, normalized_domain, official_website, careers_url,
          ats_provider, ats_slug, last_checked_at, status, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),$8,NOW())
        ON CONFLICT (normalized_domain) DO UPDATE SET
          normalized_name = COALESCE(NULLIF(EXCLUDED.normalized_name, ''), companies.normalized_name),
          official_website = COALESCE(NULLIF(EXCLUDED.official_website, ''), companies.official_website),
          careers_url = COALESCE(NULLIF(EXCLUDED.careers_url, ''), companies.careers_url),
          ats_provider = COALESCE(NULLIF(EXCLUDED.ats_provider, ''), companies.ats_provider),
          ats_slug = COALESCE(NULLIF(EXCLUDED.ats_slug, ''), companies.ats_slug),
          last_checked_at = NOW(),
          status = EXCLUDED.status,
          updated_at = NOW()
        RETURNING *`,
        [
          id,
          entry.normalizedName,
          entry.normalizedDomain,
          entry.officialWebsite || "",
          entry.careersUrl || "",
          entry.atsProvider || "",
          entry.atsSlug || "",
          entry.status || "active",
        ]
      );
      const r = res.rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        normalizedName: String(r.normalized_name),
        normalizedDomain: String(r.normalized_domain),
        officialWebsite: String(r.official_website || ""),
        careersUrl: String(r.careers_url || ""),
        atsProvider: String(r.ats_provider || ""),
        atsSlug: String(r.ats_slug || ""),
        lastCheckedAt: r.last_checked_at
          ? new Date(r.last_checked_at as string | Date).toISOString()
          : new Date().toISOString(),
        status: (String(r.status || "active") as CompanyRecord["status"]),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async listCompanies() {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM companies ORDER BY updated_at DESC LIMIT 200`
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        normalizedName: String(r.normalized_name),
        normalizedDomain: String(r.normalized_domain),
        officialWebsite: String(r.official_website || ""),
        careersUrl: String(r.careers_url || ""),
        atsProvider: String(r.ats_provider || ""),
        atsSlug: String(r.ats_slug || ""),
        lastCheckedAt: r.last_checked_at
          ? new Date(r.last_checked_at as string | Date).toISOString()
          : new Date().toISOString(),
        status: (String(r.status || "active") as CompanyRecord["status"]),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      }));
    },
    async upsertContactWithSource(contact, source) {
      await ensureSchema();
      await ensureUserRow(contact.userId);
      const cleanEmail = contact.email.trim().toLowerCase();
      const id = contact.id || `cnt-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const res = await pool.query(
        `INSERT INTO contacts (
          id, user_id, company_id, opportunity_id, role_id, recruiter_name,
          designation, email, verification_status, verification_details, verified_at, updated_at
        ) VALUES ($1,$2,NULLIF($3,''),$4,$5,$6,$7,$8,$9,$10::jsonb,NOW(),NOW())
        ON CONFLICT (user_id, email) DO UPDATE SET
          company_id = COALESCE(EXCLUDED.company_id, contacts.company_id),
          opportunity_id = COALESCE(NULLIF(EXCLUDED.opportunity_id, ''), contacts.opportunity_id),
          role_id = COALESCE(NULLIF(EXCLUDED.role_id, ''), contacts.role_id),
          recruiter_name = COALESCE(NULLIF(EXCLUDED.recruiter_name, ''), contacts.recruiter_name),
          designation = COALESCE(NULLIF(EXCLUDED.designation, ''), contacts.designation),
          verification_status = EXCLUDED.verification_status,
          verification_details = EXCLUDED.verification_details,
          verified_at = NOW(),
          updated_at = NOW()
        RETURNING *`,
        [
          id,
          contact.userId,
          contact.companyId || "",
          contact.opportunityId || "",
          contact.roleId || "",
          contact.recruiterName || "",
          contact.designation || "",
          cleanEmail,
          contact.verificationStatus,
          JSON.stringify(contact.verificationDetails || {}),
        ]
      );
      const r = res.rows[0] as Record<string, unknown>;
      const finalContactId = String(r.id);

      if (source?.sourceUrl) {
        await pool.query(
          `INSERT INTO contact_sources (id, contact_id, source_url, discovery_method, evidence_snippet)
           VALUES ($1,$2,$3,$4,$5)`,
          [
            `csrc-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            finalContactId,
            source.sourceUrl,
            source.discoveryMethod || "official_careers",
            source.evidenceSnippet || "",
          ]
        );
      }

      return {
        id: finalContactId,
        userId: String(r.user_id),
        companyId: String(r.company_id || ""),
        opportunityId: String(r.opportunity_id || ""),
        roleId: String(r.role_id || ""),
        recruiterName: String(r.recruiter_name || ""),
        designation: String(r.designation || ""),
        email: String(r.email),
        verificationStatus: String(r.verification_status) as ContactVerificationStatus,
        verificationDetails: (r.verification_details as Record<string, unknown>) || {},
        verifiedAt: r.verified_at
          ? new Date(r.verified_at as string | Date).toISOString()
          : null,
        createdAt: new Date(r.created_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async listContacts(userId) {
      await ensureSchema();
      const [cRes, sRes] = await Promise.all([
        pool.query(
          `SELECT * FROM contacts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 200`,
          [userId]
        ),
        pool.query(
          `SELECT cs.* FROM contact_sources cs
           JOIN contacts c ON c.id = cs.contact_id
           WHERE c.user_id = $1
           ORDER BY cs.discovered_at DESC`,
          [userId]
        ),
      ]);
      const srcByContact = new Map<string, ContactSourceRecord[]>();
      for (const s of sRes.rows) {
        const cid = String(s.contact_id);
        const list = srcByContact.get(cid) || [];
        list.push({
          id: String(s.id),
          contactId: cid,
          sourceUrl: String(s.source_url),
          discoveryMethod: String(s.discovery_method),
          evidenceSnippet: String(s.evidence_snippet || ""),
          discoveredAt: new Date(s.discovered_at as string | Date).toISOString(),
        });
        srcByContact.set(cid, list);
      }
      return cRes.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        companyId: String(r.company_id || ""),
        opportunityId: String(r.opportunity_id || ""),
        roleId: String(r.role_id || ""),
        recruiterName: String(r.recruiter_name || ""),
        designation: String(r.designation || ""),
        email: String(r.email),
        verificationStatus: String(r.verification_status) as ContactVerificationStatus,
        verificationDetails: (r.verification_details as Record<string, unknown>) || {},
        verifiedAt: r.verified_at
          ? new Date(r.verified_at as string | Date).toISOString()
          : null,
        createdAt: new Date(r.created_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
        sources: srcByContact.get(String(r.id)) || [],
      }));
    },
    async updateContactVerification(userId, contactId, status, details) {
      await ensureSchema();
      const res = await pool.query(
        `UPDATE contacts
         SET verification_status = $3, verification_details = $4::jsonb, verified_at = NOW(), updated_at = NOW()
         WHERE user_id = $1 AND id = $2
         RETURNING *`,
        [userId, contactId, status, JSON.stringify(details || {})]
      );
      const r = res.rows[0] as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        companyId: String(r.company_id || ""),
        opportunityId: String(r.opportunity_id || ""),
        roleId: String(r.role_id || ""),
        recruiterName: String(r.recruiter_name || ""),
        designation: String(r.designation || ""),
        email: String(r.email),
        verificationStatus: String(r.verification_status) as ContactVerificationStatus,
        verificationDetails: (r.verification_details as Record<string, unknown>) || {},
        verifiedAt: r.verified_at
          ? new Date(r.verified_at as string | Date).toISOString()
          : null,
        createdAt: new Date(r.created_at as string | Date).toISOString(),
        updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      };
    },
    async addSuppression(entry) {
      await ensureSchema();
      await ensureUserRow(entry.userId);
      const cleanEmail = entry.email.trim().toLowerCase();
      const id = `sup-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const res = await pool.query(
        `INSERT INTO suppression_list (id, user_id, email, domain, reason, source)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (user_id, email) DO UPDATE SET
           reason = EXCLUDED.reason,
           source = EXCLUDED.source
         RETURNING *`,
        [id, entry.userId, cleanEmail, entry.domain.toLowerCase(), entry.reason, entry.source]
      );
      const r = res.rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        email: String(r.email),
        domain: String(r.domain || ""),
        reason: String(r.reason),
        source: String(r.source),
        createdAt: new Date(r.created_at as string | Date).toISOString(),
      };
    },
    async listSuppressions(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM suppression_list WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        email: String(r.email),
        domain: String(r.domain || ""),
        reason: String(r.reason),
        source: String(r.source),
        createdAt: new Date(r.created_at as string | Date).toISOString(),
      }));
    },
    async removeSuppression(userId, email) {
      await ensureSchema();
      const res = await pool.query(
        `DELETE FROM suppression_list WHERE user_id = $1 AND email = $2`,
        [userId, email.trim().toLowerCase()]
      );
      return (res.rowCount || 0) > 0;
    },
    async insertDiscoveryRun(run) {
      await ensureSchema();
      await ensureUserRow(run.userId);
      const res = await pool.query(
        `INSERT INTO discovery_runs (
          id, user_id, trigger_source, companies_discovered, career_pages_checked,
          listings_found, fresh_listings, expired_skipped, websites_checked,
          active_internships, relevant_matches, duplicates_removed,
          verified_contacts, source_breakdown, status, errors
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16::jsonb)
        RETURNING created_at`,
        [
          run.id,
          run.userId,
          run.triggerSource,
          run.companiesDiscovered,
          run.careerPagesChecked,
          run.listingsFound,
          run.freshListings ?? 0,
          run.expiredSkipped ?? 0,
          run.websitesChecked ?? run.careerPagesChecked,
          run.activeInternships,
          run.relevantMatches,
          run.duplicatesRemoved,
          run.verifiedContacts,
          JSON.stringify(run.sourceBreakdown || []),
          run.status,
          JSON.stringify(run.errors || []),
        ]
      );
      return {
        ...run,
        createdAt: res.rows[0]?.created_at
          ? new Date(res.rows[0].created_at as string | Date).toISOString()
          : new Date().toISOString(),
      };
    },
    async listDiscoveryRuns(userId, limit = 20) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM discovery_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [userId, Math.max(1, Math.min(50, limit))]
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        triggerSource: String(r.trigger_source),
        companiesDiscovered: Number(r.companies_discovered || 0),
        careerPagesChecked: Number(r.career_pages_checked || 0),
        listingsFound: Number(r.listings_found || 0),
        freshListings: Number(r.fresh_listings || 0),
        expiredSkipped: Number(r.expired_skipped || 0),
        websitesChecked: Number(r.websites_checked || r.career_pages_checked || 0),
        activeInternships: Number(r.active_internships || 0),
        relevantMatches: Number(r.relevant_matches || 0),
        duplicatesRemoved: Number(r.duplicates_removed || 0),
        verifiedContacts: Number(r.verified_contacts || 0),
        sourceBreakdown: Array.isArray(r.source_breakdown)
          ? (r.source_breakdown as SourceBreakdownEntry[])
          : [],
        status: String(r.status || "completed"),
        errors: Array.isArray(r.errors) ? (r.errors as string[]) : [],
        createdAt: new Date(r.created_at as string | Date).toISOString(),
      }));
    },
    async countSentToday(userId, tzOffsetMinutes = -330) {
      await ensureSchema();
      const shiftMs = -tzOffsetMinutes * 60_000;
      const localNow = new Date(Date.now() + shiftMs);
      const localMidnight = Date.UTC(
        localNow.getUTCFullYear(),
        localNow.getUTCMonth(),
        localNow.getUTCDate()
      );
      const utcDayStart = new Date(localMidnight - shiftMs);
      const res = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM mail_runs
         WHERE user_id = $1 AND status = 'sent' AND trigger_source <> 'test-self' AND created_at >= $2`,
        [userId, utcDayStart]
      );
      return Number(res.rows[0]?.cnt || 0);
    },
    async hasRecentCompanyOutreach(
      userId,
      companyName,
      recipientEmail,
      cooldownDays = 14
    ) {
      await ensureSchema();
      const cutoff = new Date(Date.now() - cooldownDays * 86_400_000);
      const cleanEmail = recipientEmail.trim().toLowerCase();
      const recDomain = cleanEmail.split("@")[1] || "";
      const normComp = companyName.trim().toLowerCase();
      const res = await pool.query(
        `SELECT 1 FROM mail_runs
         WHERE user_id = $1
           AND status = 'sent'
           AND trigger_source <> 'test-self'
           AND created_at >= $2
           AND (
             LOWER(recipient_email) = $3
             OR ($4 <> '' AND LOWER(company) = $4)
             OR ($5 <> '' AND LOWER(recipient_email) LIKE ('%@' || $5))
           )
         LIMIT 1`,
        [userId, cutoff, cleanEmail, normComp, recDomain]
      );
      return (res.rowCount || 0) > 0;
    },
    async upsertEmailCampaign(campaign) {
      await ensureSchema();
      await ensureUserRow(campaign.userId);
      const ensureTableSql = `
        CREATE TABLE IF NOT EXISTS email_campaigns (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          campaign_date TEXT NOT NULL,
          target_count INTEGER NOT NULL DEFAULT 10,
          sent_count INTEGER NOT NULL DEFAULT 0,
          failed_count INTEGER NOT NULL DEFAULT 0,
          verified_leads_found INTEGER NOT NULL DEFAULT 0,
          companies_researched INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'idle',
          summary_log JSONB NOT NULL DEFAULT '[]'::jsonb,
          last_error TEXT NOT NULL DEFAULT '',
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          completed_at TIMESTAMPTZ,
          UNIQUE (user_id, campaign_date)
        )
      `;
      await pool.query(ensureTableSql).catch(() => undefined);
      const res = await pool.query(
        `INSERT INTO email_campaigns (
          id, user_id, campaign_date, target_count, sent_count, failed_count,
          verified_leads_found, companies_researched, status, summary_log, last_error,
          started_at, updated_at, completed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,NOW(),$13)
        ON CONFLICT (user_id, campaign_date) DO UPDATE SET
          target_count = EXCLUDED.target_count,
          sent_count = EXCLUDED.sent_count,
          failed_count = EXCLUDED.failed_count,
          verified_leads_found = EXCLUDED.verified_leads_found,
          companies_researched = EXCLUDED.companies_researched,
          status = EXCLUDED.status,
          summary_log = EXCLUDED.summary_log,
          last_error = EXCLUDED.last_error,
          updated_at = NOW(),
          completed_at = EXCLUDED.completed_at
        RETURNING *`,
        [
          campaign.id,
          campaign.userId,
          campaign.campaignDate,
          campaign.targetCount,
          campaign.sentCount,
          campaign.failedCount,
          campaign.verifiedLeadsFound,
          campaign.companiesResearched,
          campaign.status,
          JSON.stringify((campaign.summaryLog || []).slice(-60)),
          campaign.lastError || "",
          campaign.startedAt || new Date().toISOString(),
          campaign.completedAt || null,
        ]
      );
      const row = res.rows[0] as Record<string, unknown>;
      return {
        id: String(row.id),
        userId: String(row.user_id),
        campaignDate: String(row.campaign_date),
        targetCount: Number(row.target_count || 10),
        sentCount: Number(row.sent_count || 0),
        failedCount: Number(row.failed_count || 0),
        verifiedLeadsFound: Number(row.verified_leads_found || 0),
        companiesResearched: Number(row.companies_researched || 0),
        status: String(row.status || "idle") as EmailCampaignRecord["status"],
        summaryLog: Array.isArray(row.summary_log) ? row.summary_log.map(String) : [],
        lastError: String(row.last_error || ""),
        startedAt: new Date(row.started_at as string | Date).toISOString(),
        updatedAt: new Date(row.updated_at as string | Date).toISOString(),
        completedAt: row.completed_at
          ? new Date(row.completed_at as string | Date).toISOString()
          : null,
      };
    },
    async getTodayEmailCampaign(userId, campaignDate) {
      await ensureSchema();
      try {
        const res = await pool.query(
          `SELECT * FROM email_campaigns WHERE user_id = $1 AND campaign_date = $2 LIMIT 1`,
          [userId, campaignDate]
        );
        const row = res.rows[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        return {
          id: String(row.id),
          userId: String(row.user_id),
          campaignDate: String(row.campaign_date),
          targetCount: Number(row.target_count || 10),
          sentCount: Number(row.sent_count || 0),
          failedCount: Number(row.failed_count || 0),
          verifiedLeadsFound: Number(row.verified_leads_found || 0),
          companiesResearched: Number(row.companies_researched || 0),
          status: String(row.status || "idle") as EmailCampaignRecord["status"],
          summaryLog: Array.isArray(row.summary_log) ? row.summary_log.map(String) : [],
          lastError: String(row.last_error || ""),
          startedAt: new Date(row.started_at as string | Date).toISOString(),
          updatedAt: new Date(row.updated_at as string | Date).toISOString(),
          completedAt: row.completed_at
            ? new Date(row.completed_at as string | Date).toISOString()
            : null,
        };
      } catch {
        return null;
      }
    },
    async getSourceCursors(userId) {
      await ensureSchema();
      try {
        const res = await pool.query(
          `SELECT * FROM source_cursors WHERE user_id = $1`,
          [userId]
        );
        return res.rows.map((r) => ({
          userId: String(r.user_id),
          sourceKey: String(r.source_key),
          cursorValue: String(r.cursor_value || "0"),
          lastScannedAt: r.last_scanned_at
            ? new Date(r.last_scanned_at as string | Date).toISOString()
            : new Date().toISOString(),
          lastListings: Number(r.last_listings || 0),
          lastMatches: Number(r.last_matches || 0),
          lastVerifiedEmails: Number(r.last_verified_emails || 0),
          consecutiveEmptyRuns: Number(r.consecutive_empty_runs || 0),
        }));
      } catch {
        return [];
      }
    },
    async upsertSourceCursor(cursor) {
      await ensureSchema();
      await ensureUserRow(cursor.userId);
      await pool.query(
        `CREATE TABLE IF NOT EXISTS source_cursors (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          source_key TEXT NOT NULL,
          cursor_value TEXT NOT NULL DEFAULT '0',
          last_scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_listings INTEGER NOT NULL DEFAULT 0,
          last_matches INTEGER NOT NULL DEFAULT 0,
          last_verified_emails INTEGER NOT NULL DEFAULT 0,
          consecutive_empty_runs INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, source_key)
        )`
      ).catch(() => undefined);
      const res = await pool.query(
        `INSERT INTO source_cursors (
          user_id, source_key, cursor_value, last_scanned_at,
          last_listings, last_matches, last_verified_emails, consecutive_empty_runs
        ) VALUES ($1,$2,$3,NOW(),$4,$5,$6,$7)
        ON CONFLICT (user_id, source_key) DO UPDATE SET
          cursor_value = EXCLUDED.cursor_value,
          last_scanned_at = NOW(),
          last_listings = EXCLUDED.last_listings,
          last_matches = EXCLUDED.last_matches,
          last_verified_emails = EXCLUDED.last_verified_emails,
          consecutive_empty_runs = EXCLUDED.consecutive_empty_runs
        RETURNING *`,
        [
          cursor.userId,
          cursor.sourceKey,
          cursor.cursorValue,
          cursor.lastListings,
          cursor.lastMatches,
          cursor.lastVerifiedEmails,
          cursor.consecutiveEmptyRuns,
        ]
      );
      const r = res.rows[0] as Record<string, unknown>;
      return {
        userId: String(r.user_id),
        sourceKey: String(r.source_key),
        cursorValue: String(r.cursor_value || "0"),
        lastScannedAt: r.last_scanned_at
          ? new Date(r.last_scanned_at as string | Date).toISOString()
          : new Date().toISOString(),
        lastListings: Number(r.last_listings || 0),
        lastMatches: Number(r.last_matches || 0),
        lastVerifiedEmails: Number(r.last_verified_emails || 0),
        consecutiveEmptyRuns: Number(r.consecutive_empty_runs || 0),
      };
    },
  };
}
