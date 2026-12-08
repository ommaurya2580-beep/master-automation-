import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import {
  JobsMailStore,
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
  };
}
