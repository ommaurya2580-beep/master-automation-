import crypto from "node:crypto";
import pg from "pg";
import { type CopilotRecord, CopilotStore } from "./store.js";

const { Pool } = pg;

export interface ICopilotRepo {
  listForUser(userId: string): Promise<CopilotRecord[]>;
  addForUser(record: CopilotRecord): Promise<CopilotRecord>;
  updateForUser(
    userId: string,
    appId: string,
    patch: Partial<CopilotRecord>
  ): Promise<CopilotRecord | null>;
  issuePairingToken(userId: string): Promise<string>;
  resolvePairingToken(token: string): Promise<string | null>;
}

export function createCopilotRepository(dataFile: string): ICopilotRepo {
  const databaseUrl =
    process.env.COPILOT_DATABASE_URL ||
    process.env.AUTH_DATABASE_URL ||
    process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new CopilotStore(dataFile);
    const localTokens = new Map<string, string>();
    return {
      async listForUser(userId) {
        return jsonStore.listForUser(userId);
      },
      async addForUser(record) {
        return jsonStore.addForUser(record);
      },
      async updateForUser(userId, appId, patch) {
        return jsonStore.updateForUser(userId, appId, patch);
      },
      async issuePairingToken(userId) {
        const token = `cad_pair_${crypto.randomBytes(12).toString("hex")}`;
        localTokens.set(token, userId);
        return token;
      },
      async resolvePairingToken(token) {
        return localTokens.get(token) || null;
      },
    };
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
      CREATE TABLE IF NOT EXISTS copilot_applications (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        role TEXT NOT NULL,
        company TEXT NOT NULL,
        location TEXT NOT NULL,
        stipend TEXT NOT NULL,
        match_score INTEGER NOT NULL DEFAULT 80,
        status TEXT NOT NULL DEFAULT 'queued',
        pause_reason TEXT,
        updated_at TEXT NOT NULL,
        screening_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
        PRIMARY KEY (user_id, id)
      );
      CREATE TABLE IF NOT EXISTS copilot_pairing_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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

  function mapRow(row: Record<string, unknown>): CopilotRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      platform: row.platform as CopilotRecord["platform"],
      role: String(row.role),
      company: String(row.company),
      location: String(row.location),
      stipend: String(row.stipend),
      matchScore: Number(row.match_score),
      status: row.status as CopilotRecord["status"],
      pauseReason: row.pause_reason ? String(row.pause_reason) : undefined,
      updatedAt: String(row.updated_at),
      screeningQuestions:
        (row.screening_questions as CopilotRecord["screeningQuestions"]) || [],
    };
  }

  return {
    async listForUser(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM copilot_applications WHERE user_id = $1`,
        [userId]
      );
      return res.rows.map(mapRow);
    },
    async addForUser(record) {
      await ensureSchema();
      await ensureUserRow(record.userId);
      await pool.query(
        `INSERT INTO copilot_applications (
          id, user_id, platform, role, company, location, stipend, match_score,
          status, pause_reason, updated_at, screening_questions
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
        [
          record.id,
          record.userId,
          record.platform,
          record.role,
          record.company,
          record.location,
          record.stipend,
          record.matchScore,
          record.status,
          record.pauseReason || null,
          record.updatedAt,
          JSON.stringify(record.screeningQuestions),
        ]
      );
      return record;
    },
    async updateForUser(userId, appId, patch) {
      await ensureSchema();
      const existing = (await this.listForUser(userId)).find((a) => a.id === appId);
      if (!existing) return null;
      const merged = { ...existing, ...patch };
      await pool.query(
        `UPDATE copilot_applications SET
          status = $3,
          pause_reason = $4,
          updated_at = $5,
          screening_questions = $6::jsonb
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          appId,
          merged.status,
          merged.pauseReason || null,
          merged.updatedAt,
          JSON.stringify(merged.screeningQuestions),
        ]
      );
      return merged;
    },
    async issuePairingToken(userId) {
      await ensureSchema();
      await ensureUserRow(userId);
      const token = `cad_pair_${crypto.randomBytes(12).toString("hex")}`;
      await pool.query(
        `INSERT INTO copilot_pairing_tokens (token, user_id) VALUES ($1, $2)`,
        [token, userId]
      );
      return token;
    },
    async resolvePairingToken(token) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT user_id FROM copilot_pairing_tokens WHERE token = $1`,
        [token]
      );
      return res.rows[0] ? String(res.rows[0].user_id) : null;
    },
  };
}
