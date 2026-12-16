import pg from "pg";
import {
  type AutomationRunRecord,
  type ManagedRepoRecord,
  RepoStore,
} from "./store.js";

const { Pool } = pg;

export interface RepoScheduleMeta {
  id: string;
  userId: string;
  scheduleTimes: string[];
  scheduleTzOffset: number;
  lastAutoSlot: string;
  updatedAt?: string;
}

export interface IRepoRepository {
  listForUser(userId: string): Promise<ManagedRepoRecord[]>;
  listAllEnabledRepos(): Promise<ManagedRepoRecord[]>;
  listEnabledSchedules(): Promise<RepoScheduleMeta[]>;
  findById(userId: string, repoId: string): Promise<ManagedRepoRecord | undefined>;
  addRepo(repo: ManagedRepoRecord): Promise<ManagedRepoRecord>;
  deleteRepo(userId: string, repoId: string): Promise<boolean>;
  updateRepo(
    userId: string,
    repoId: string,
    patch: Partial<ManagedRepoRecord>
  ): Promise<ManagedRepoRecord | null>;
  claimAutoSlot(
    userId: string,
    repoId: string,
    slotKey: string
  ): Promise<boolean>;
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
        | "minCommitsPerRun"
        | "maxCommitsPerRun"
        | "lastAutoSlot"
        | "scheduleTimes"
        | "scheduleTzOffset"
        | "scheduleCron"
      >
    >
  ): Promise<ManagedRepoRecord[]>;
  insertRun(run: Omit<AutomationRunRecord, "createdAt">): Promise<AutomationRunRecord>;
  listRunsForUser(userId: string, limit?: number): Promise<AutomationRunRecord[]>;
}

export function createGitHubRepository(dataFile: string): IRepoRepository {
  const databaseUrl =
    process.env.GITHUB_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    const jsonStore = new RepoStore(dataFile);
    return {
      async listForUser(userId) {
        return jsonStore.listForUser(userId);
      },
      async listAllEnabledRepos() {
        return jsonStore.listAllEnabledRepos();
      },
      async listEnabledSchedules() {
        return jsonStore.listAllEnabledRepos().map((r) => ({
          id: r.id,
          userId: r.userId,
          scheduleTimes: r.scheduleTimes || ["09:00"],
          scheduleTzOffset: r.scheduleTzOffset ?? -330,
          lastAutoSlot: r.lastAutoSlot || "",
          updatedAt: r.updatedAt,
        }));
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
      async claimAutoSlot(userId, repoId, slotKey) {
        return jsonStore.claimAutoSlot(userId, repoId, slotKey);
      },
      async enableAllForUser(userId) {
        return jsonStore.enableAllForUser(userId);
      },
      async bulkUpdateForUser(userId, patch) {
        return jsonStore.bulkUpdateForUser(userId, patch);
      },
      async insertRun(run) {
        return jsonStore.insertRun(run);
      },
      async listRunsForUser(userId, limit) {
        return jsonStore.listRunsForUser(userId, limit);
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
        min_commits_per_run INTEGER NOT NULL DEFAULT 1,
        max_commits_per_run INTEGER NOT NULL DEFAULT 1,
        last_auto_slot TEXT NOT NULL DEFAULT '',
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
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS min_commits_per_run INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS max_commits_per_run INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS last_auto_slot TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS automation_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        repo_id TEXT NOT NULL,
        repo_full_name TEXT NOT NULL,
        trigger_source TEXT NOT NULL DEFAULT 'scheduled-cron',
        scheduled_slot TEXT NOT NULL DEFAULT '',
        maintenance_mode TEXT NOT NULL DEFAULT 'replace-fix',
        file_path TEXT NOT NULL,
        commit_policy TEXT NOT NULL DEFAULT 'pr-review',
        status TEXT NOT NULL DEFAULT 'pushed',
        commit_sha TEXT NOT NULL DEFAULT '',
        pr_url TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_automation_runs_user_created ON automation_runs (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_repos_enabled ON managed_repos (enabled, updated_at DESC);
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
      minCommitsPerRun:
        typeof row.min_commits_per_run === "number" ? row.min_commits_per_run : 1,
      maxCommitsPerRun:
        typeof row.max_commits_per_run === "number" ? row.max_commits_per_run : 1,
      lastAutoSlot:
        typeof row.last_auto_slot === "string" ? row.last_auto_slot : "",
      updatedAt: row.updated_at
        ? new Date(row.updated_at as string | Date).toISOString()
        : undefined,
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
    async listAllEnabledRepos() {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM managed_repos WHERE enabled = TRUE ORDER BY updated_at DESC`
      );
      return res.rows.map(mapRow);
    },
    async listEnabledSchedules() {
      await ensureSchema();
      const res = await pool.query(
        `SELECT id, user_id, schedule_times, schedule_tz_offset, last_auto_slot, updated_at
         FROM managed_repos
         WHERE enabled = TRUE
         ORDER BY updated_at DESC`
      );
      return res.rows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        scheduleTimes:
          Array.isArray(row.schedule_times) && row.schedule_times.length > 0
            ? row.schedule_times.map(String)
            : ["09:00"],
        scheduleTzOffset:
          typeof row.schedule_tz_offset === "number" ? row.schedule_tz_offset : -330,
        lastAutoSlot:
          typeof row.last_auto_slot === "string" ? row.last_auto_slot : "",
        updatedAt: row.updated_at
          ? new Date(row.updated_at as string | Date).toISOString()
          : undefined,
      }));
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
          min_commits_per_run, max_commits_per_run,
          schedule_cron, schedule_times, schedule_tz_offset,
          last_commit_at, last_commit_sha, open_issues_detected, commits_this_week,
          rules, sample_source, latest_patch, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19::jsonb,$20,$21::jsonb,NOW())
        ON CONFLICT (user_id, id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          commit_policy = EXCLUDED.commit_policy,
          maintenance_mode = EXCLUDED.maintenance_mode,
          custom_prompt = EXCLUDED.custom_prompt,
          min_commits_per_run = EXCLUDED.min_commits_per_run,
          max_commits_per_run = EXCLUDED.max_commits_per_run,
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
          repo.minCommitsPerRun ?? 1,
          repo.maxCommitsPerRun ?? 1,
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
          min_commits_per_run = $7,
          max_commits_per_run = $8,
          last_auto_slot = $9,
          schedule_cron = $10,
          schedule_times = $11::jsonb,
          schedule_tz_offset = $12,
          last_commit_at = $13,
          last_commit_sha = $14,
          open_issues_detected = $15,
          commits_this_week = $16,
          latest_patch = $17::jsonb,
          updated_at = NOW()
         WHERE user_id = $1 AND id = $2`,
        [
          userId,
          repoId,
          merged.enabled,
          merged.commitPolicy,
          merged.maintenanceMode,
          merged.customPrompt || "",
          merged.minCommitsPerRun ?? 1,
          merged.maxCommitsPerRun ?? 1,
          merged.lastAutoSlot || "",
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
      return { ...merged, updatedAt: new Date().toISOString() };
    },
    async claimAutoSlot(userId, repoId, slotKey) {
      if (!slotKey) return true;
      await ensureSchema();
      const res = await pool.query(
        `UPDATE managed_repos
         SET last_auto_slot = $3, updated_at = NOW()
         WHERE user_id = $1 AND id = $2 AND COALESCE(last_auto_slot, '') <> $3
         RETURNING id`,
        [userId, repoId, slotKey]
      );
      return (res.rowCount ?? 0) > 0;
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
      if (typeof patch.minCommitsPerRun === "number") {
        params.push(patch.minCommitsPerRun);
        sets.push(`min_commits_per_run = $${params.length}`);
      }
      if (typeof patch.maxCommitsPerRun === "number") {
        params.push(patch.maxCommitsPerRun);
        sets.push(`max_commits_per_run = $${params.length}`);
      }
      if (Array.isArray(patch.scheduleTimes) && patch.scheduleTimes.length > 0) {
        params.push(JSON.stringify(patch.scheduleTimes));
        sets.push(`schedule_times = $${params.length}::jsonb`);
      }
      if (typeof patch.lastAutoSlot === "string") {
        params.push(patch.lastAutoSlot);
        sets.push(`last_auto_slot = $${params.length}`);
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
    async insertRun(run) {
      await ensureSchema();
      await ensureUserRow(run.userId);
      const res = await pool.query(
        `INSERT INTO automation_runs (
          id, user_id, repo_id, repo_full_name, trigger_source, scheduled_slot,
          maintenance_mode, file_path, commit_policy, status, commit_sha, pr_url, summary, error_message
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING created_at`,
        [
          run.id,
          run.userId,
          run.repoId,
          run.repoFullName,
          run.triggerSource,
          run.scheduledSlot,
          run.maintenanceMode,
          run.filePath,
          run.commitPolicy,
          run.status,
          run.commitSha,
          run.prUrl,
          run.summary,
          run.errorMessage,
        ]
      );
      const createdAt = res.rows[0]?.created_at
        ? new Date(res.rows[0].created_at as string | Date).toISOString()
        : new Date().toISOString();
      return { ...run, createdAt };
    },
    async listRunsForUser(userId, limit = 30) {
      await ensureSchema();
      const res = await pool.query(
        `SELECT * FROM automation_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [userId, Math.max(1, Math.min(100, limit))]
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        repoId: String(r.repo_id),
        repoFullName: String(r.repo_full_name),
        triggerSource: r.trigger_source as AutomationRunRecord["triggerSource"],
        scheduledSlot: String(r.scheduled_slot || ""),
        maintenanceMode:
          (r.maintenance_mode as AutomationRunRecord["maintenanceMode"]) ||
          "replace-fix",
        filePath: String(r.file_path || ""),
        commitPolicy: r.commit_policy as AutomationRunRecord["commitPolicy"],
        status: r.status as AutomationRunRecord["status"],
        commitSha: String(r.commit_sha || ""),
        prUrl: String(r.pr_url || ""),
        summary: String(r.summary || ""),
        errorMessage: String(r.error_message || ""),
        createdAt: r.created_at
          ? new Date(r.created_at as string | Date).toISOString()
          : new Date().toISOString(),
      }));
    },
  };
}
