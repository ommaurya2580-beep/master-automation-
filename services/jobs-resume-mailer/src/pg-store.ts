import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import {
  type AuditLogRecord,
  type GmailAccountRecord,
  JobsMailStore,
  type MailAutomationSettingsRecord,
  type MailRunRecord,
  type OAuthTokenMetaRecord,
  type OpportunityRecord,
  type RoleResumeRecord,
} from "./store.js";

const { Pool } = pg;

export interface RoleWithBuffer extends RoleResumeRecord {
  pdfBuffer?: Buffer;
}

export interface IJobsMailRepo {
  readonly outboxDir: string;
  listRoles(userId: string): Promise<RoleWithBuffer[]>;
  saveRoleWithPdf(params: {
    userId: string;
    roleId?: string;
    roleName: string;
    keywords: string[];
    resumeFileName: string;
    pdfBase64?: string;
  }): Promise<RoleWithBuffer>;
  updateRole(
    userId: string,
    roleId: string,
    patch: Partial<RoleResumeRecord>
  ): Promise<RoleWithBuffer | null>;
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
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new JobsMailStore(dataDir);
    return {
      outboxDir: jsonStore.outboxDir,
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
    };
  }

  const outboxDir = path.join(dataDir, "outbox");
  if (!fs.existsSync(outboxDir)) {
    fs.mkdirSync(outboxDir, { recursive: true });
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
    max: process.env.VERCEL ? 1 : 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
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
    `)
        .then(() => undefined)
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    return initPromise;
  }

  function mapRoleRow(row: Record<string, unknown>): RoleWithBuffer {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      roleName: String(row.role_name),
      keywords: (row.keywords as string[]) || [],
      resumeFileName: String(row.resume_file_name),
      resumeSizeKb: Number(row.resume_size_kb),
      resumeUpdatedAt: String(row.resume_updated_at),
      resumePath: "",
      enabled: Boolean(row.enabled),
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
      tailoredResume: row.tailored_resume as OpportunityRecord["tailoredResume"],
      emailDraft: row.email_draft as OpportunityRecord["emailDraft"],
    };
  }

  return {
    outboxDir,
    async listRoles(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM role_profiles WHERE user_id = $1 ORDER BY id`,
        [userId]
      );
      return res.rows.map(mapRoleRow);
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

      await pool.query(
        `INSERT INTO role_profiles (
          id, user_id, role_name, keywords, resume_file_name, resume_size_kb, resume_updated_at, pdf_bytes, enabled
        ) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,TRUE)
        ON CONFLICT (user_id, id) DO UPDATE SET
          role_name = EXCLUDED.role_name,
          keywords = EXCLUDED.keywords,
          resume_file_name = EXCLUDED.resume_file_name,
          resume_size_kb = EXCLUDED.resume_size_kb,
          resume_updated_at = EXCLUDED.resume_updated_at,
          pdf_bytes = EXCLUDED.pdf_bytes`,
        [
          id,
          params.userId,
          params.roleName,
          JSON.stringify(params.keywords),
          params.resumeFileName,
          sizeKb,
          updatedAt,
          buf,
        ]
      );
      return {
        id,
        userId: params.userId,
        roleName: params.roleName,
        keywords: params.keywords,
        resumeFileName: params.resumeFileName,
        resumeSizeKb: sizeKb,
        resumeUpdatedAt: updatedAt,
        resumePath: "",
        enabled: true,
        pdfBuffer: buf,
      };
    },
    async updateRole(userId, roleId, patch) {
      await ensureSchema();
      const existing = (await this.listRoles(userId)).find((r) => r.id === roleId);
      if (!existing) return null;
      const merged = { ...existing, ...patch };
      await pool.query(
        `UPDATE role_profiles SET enabled = $3, keywords = $4::jsonb WHERE user_id = $1 AND id = $2`,
        [userId, roleId, merged.enabled, JSON.stringify(merged.keywords)]
      );
      return merged;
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
            tech_stack, recipient_email, mail_status, jd_summary, tailored_resume, email_draft
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17::jsonb,$18::jsonb)
          ON CONFLICT (user_id, id) DO NOTHING`,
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
          email_draft = $6::jsonb
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          jobId,
          merged.matchedRoleId,
          merged.attachedResumeName,
          merged.mailStatus,
          JSON.stringify(merged.emailDraft),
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
          user_id, enabled, schedule_mode, global_schedule_times,
          schedule_tz_offset, daily_cap, last_auto_slot, updated_at
        ) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          schedule_mode = EXCLUDED.schedule_mode,
          global_schedule_times = EXCLUDED.global_schedule_times,
          schedule_tz_offset = EXCLUDED.schedule_tz_offset,
          daily_cap = EXCLUDED.daily_cap,
          last_auto_slot = EXCLUDED.last_auto_slot,
          updated_at = NOW()`,
        [
          userId,
          merged.enabled,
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
  };
}
