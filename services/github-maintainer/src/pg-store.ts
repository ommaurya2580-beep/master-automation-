import pg from "pg";
import { type ManagedRepoRecord, RepoStore } from "./store.js";

const { Pool } = pg;

export interface IRepoRepository {
  listForUser(userId: string): Promise<ManagedRepoRecord[]>;
  findById(userId: string, repoId: string): Promise<ManagedRepoRecord | undefined>;
  addRepo(repo: ManagedRepoRecord): Promise<ManagedRepoRecord>;
  deleteRepo(userId: string, repoId: string): Promise<boolean>;
  updateRepo(
    userId: string,
    repoId: string,
    patch: Partial<ManagedRepoRecord>
  ): Promise<ManagedRepoRecord | null>;
  enableAllForUser(userId: string): Promise<ManagedRepoRecord[]>;
  bulkUpdateForUser(
    userId: string,
    patch: Partial<
      Pick<
        ManagedRepoRecord,
        | "enabled"
        | "commitPolicy"
        | "maintenanceMode"
        | "customPrompt"
        | "scheduleTimes"
        | "scheduleTzOffset"
        | "scheduleCron"
      >
    >
  ): Promise<ManagedRepoRecord[]>;
}

export function createGitHubRepository(dataFile: string): IRepoRepository {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new RepoStore(dataFile);
    return {
      async listForUser(userId) {
        return jsonStore.listForUser(userId);
      },
      async findById(userId, repoId) {
        return jsonStore.findById(userId, repoId);
      },
      async addRepo(repo) {
        return jsonStore.addRepo(repo);
      },
      async deleteRepo(userId, repoId) {
        return jsonStore.deleteRepo(userId, repoId);
      },
      async updateRepo(userId, repoId, patch) {
        return jsonStore.updateRepo(userId, repoId, patch);
      },
      async enableAllForUser(userId) {
        return jsonStore.enableAllForUser(userId);
      },
      async bulkUpdateForUser(userId, patch) {
        return jsonStore.bulkUpdateForUser(userId, patch);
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
    max: process.env.VERCEL ? 1 : 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
  });
  pool.on("error", () => {});

  const knownUsers = new Set<string>();
  async function ensureUserRow(userId: string) {
    if (knownUsers.has(userId)) return;
    await pool.query(
      `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Developer', 'user') ON CONFLICT (id) DO NOTHING`,
      [userId, `${userId}@firebase.local`]
    ).catch(() => undefined);
    knownUsers.add(userId);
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
      CREATE TABLE IF NOT EXISTS managed_repos (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        full_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'fullstack',
        branch TEXT NOT NULL DEFAULT 'main',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        commit_policy TEXT NOT NULL DEFAULT 'pr-review',
        maintenance_mode TEXT NOT NULL DEFAULT 'replace-fix',
        custom_prompt TEXT NOT NULL DEFAULT '',
        schedule_cron TEXT NOT NULL DEFAULT '0 9 * * *',
        schedule_times JSONB NOT NULL DEFAULT '["09:00"]'::jsonb,
        schedule_tz_offset INTEGER NOT NULL DEFAULT -330,
        last_commit_at TEXT NOT NULL DEFAULT 'Pending scan',
        last_commit_sha TEXT NOT NULL DEFAULT '-------',
        open_issues_detected INTEGER NOT NULL DEFAULT 0,
        commits_this_week INTEGER NOT NULL DEFAULT 0,
        rules JSONB NOT NULL DEFAULT '[]'::jsonb,
        sample_source TEXT NOT NULL DEFAULT '',
        latest_patch JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, id)
      );
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS maintenance_mode TEXT NOT NULL DEFAULT 'replace-fix';
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS custom_prompt TEXT NOT NULL DEFAULT '';
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS schedule_times JSONB NOT NULL DEFAULT '["09:00"]'::jsonb;
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS schedule_tz_offset INTEGER NOT NULL DEFAULT -330;
    `)
        .then(() => undefined)
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    return initPromise;
  }

  function mapRow(row: Record<string, unknown>): ManagedRepoRecord {
    const rawTimes = row.schedule_times;
    const scheduleTimes =
      Array.isArray(rawTimes) && rawTimes.length > 0
        ? rawTimes.map(String)
        : ["09:00"];
    return {
      id: String(row.id),
      userId: String(row.user_id),
      fullName: String(row.full_name),
      category: row.category as ManagedRepoRecord["category"],
      branch: String(row.branch),
      enabled: Boolean(row.enabled),
      commitPolicy: row.commit_policy as ManagedRepoRecord["commitPolicy"],
      maintenanceMode:
        (row.maintenance_mode as ManagedRepoRecord["maintenanceMode"]) ||
        "replace-fix",
      customPrompt: typeof row.custom_prompt === "string" ? row.custom_prompt : "",
      scheduleCron: String(row.schedule_cron),
      scheduleTimes,
      scheduleTzOffset:
        typeof row.schedule_tz_offset === "number" ? row.schedule_tz_offset : -330,
      lastCommitAt: String(row.last_commit_at),
      lastCommitSha: String(row.last_commit_sha),
      openIssuesDetected: Number(row.open_issues_detected),
      commitsThisWeek: Number(row.commits_this_week),
      rules: (row.rules as string[]) || [],
      sampleSource: String(row.sample_source || ""),
      latestPatch: row.latest_patch as ManagedRepoRecord["latestPatch"],
    };
  }

  return {
    async listForUser(userId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM managed_repos WHERE user_id = $1 ORDER BY updated_at DESC`,
        [userId]
      );
      return res.rows.map(mapRow);
    },
    async findById(userId, repoId) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM managed_repos WHERE user_id = $1 AND id = $2`,
        [userId, repoId]
      );
      return res.rows[0] ? mapRow(res.rows[0]) : undefined;
    },
    async addRepo(repo) {
      await ensureSchema();
      await ensureUserRow(repo.userId);
      await pool.query(
        `INSERT INTO managed_repos (
          id, user_id, full_name, category, branch, enabled, commit_policy, maintenance_mode, custom_prompt,
          schedule_cron, schedule_times, schedule_tz_offset,
          last_commit_at, last_commit_sha, open_issues_detected, commits_this_week,
          rules, sample_source, latest_patch, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17::jsonb,$18,$19::jsonb,NOW())
        ON CONFLICT (user_id, id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          commit_policy = EXCLUDED.commit_policy,
          maintenance_mode = EXCLUDED.maintenance_mode,
          custom_prompt = EXCLUDED.custom_prompt,
          schedule_times = EXCLUDED.schedule_times,
          schedule_tz_offset = EXCLUDED.schedule_tz_offset,
          updated_at = NOW()`,
        [
          repo.id,
          repo.userId,
          repo.fullName,
          repo.category,
          repo.branch,
          repo.enabled,
          repo.commitPolicy,
          repo.maintenanceMode,
          repo.customPrompt || "",
          repo.scheduleCron,
          JSON.stringify(repo.scheduleTimes || ["09:00"]),
          repo.scheduleTzOffset ?? -330,
          repo.lastCommitAt,
          repo.lastCommitSha,
          repo.openIssuesDetected,
          repo.commitsThisWeek,
          JSON.stringify(repo.rules),
          repo.sampleSource,
          JSON.stringify(repo.latestPatch),
        ]
      );
      return repo;
    },
    async deleteRepo(userId, repoId) {
      await ensureSchema();
      const res = await pool.query(
        `DELETE FROM managed_repos WHERE user_id = $1 AND id = $2`,
        [userId, repoId]
      );
      return (res.rowCount ?? 0) > 0;
    },
    async updateRepo(userId, repoId, patch) {
      await ensureSchema();
      const existing = await this.findById(userId, repoId);
      if (!existing) return null;
      const merged: ManagedRepoRecord = { ...existing, ...patch };
      await pool.query(
        `UPDATE managed_repos SET
          enabled = $3,
          commit_policy = $4,
          maintenance_mode = $5,
          custom_prompt = $6,
          schedule_cron = $7,
          schedule_times = $8::jsonb,
          schedule_tz_offset = $9,
          last_commit_at = $10,
          last_commit_sha = $11,
          open_issues_detected = $12,
          commits_this_week = $13,
          latest_patch = $14::jsonb,
          updated_at = NOW()
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          repoId,
          merged.enabled,
          merged.commitPolicy,
          merged.maintenanceMode,
          merged.customPrompt || "",
          merged.scheduleCron,
          JSON.stringify(merged.scheduleTimes || ["09:00"]),
          merged.scheduleTzOffset ?? -330,
          merged.lastCommitAt,
          merged.lastCommitSha,
          merged.openIssuesDetected,
          merged.commitsThisWeek,
          JSON.stringify(merged.latestPatch),
        ]
      );
      return merged;
    },
    async enableAllForUser(userId) {
      await ensureSchema();
      await pool.query(
        `UPDATE managed_repos SET enabled = TRUE, updated_at = NOW() WHERE user_id = $1`,
        [userId]
      );
      return this.listForUser(userId);
    },
    async bulkUpdateForUser(userId, patch) {
      await ensureSchema();
      const sets: string[] = ["updated_at = NOW()"];
      const params: unknown[] = [userId];
      if (typeof patch.enabled === "boolean") {
        params.push(patch.enabled);
        sets.push(`enabled = $${params.length}`);
      }
      if (patch.commitPolicy) {
        params.push(patch.commitPolicy);
        sets.push(`commit_policy = $${params.length}`);
      }
      if (patch.maintenanceMode) {
        params.push(patch.maintenanceMode);
        sets.push(`maintenance_mode = $${params.length}`);
      }
      if (typeof patch.customPrompt === "string") {
        params.push(patch.customPrompt);
        sets.push(`custom_prompt = $${params.length}`);
      }
      if (Array.isArray(patch.scheduleTimes) && patch.scheduleTimes.length > 0) {
        params.push(JSON.stringify(patch.scheduleTimes));
        sets.push(`schedule_times = $${params.length}::jsonb`);
      }
      if (typeof patch.scheduleTzOffset === "number") {
        params.push(patch.scheduleTzOffset);
        sets.push(`schedule_tz_offset = $${params.length}`);
      }
      if (patch.scheduleCron) {
        params.push(patch.scheduleCron);
        sets.push(`schedule_cron = $${params.length}`);
      }
      await pool.query(
        `UPDATE managed_repos SET ${sets.join(", ")} WHERE user_id = $1`,
        params
      );
      return this.listForUser(userId);
    },
  };
}
