import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require(
  path.join(process.cwd(), "services", "auth-vault", "node_modules", "pg")
);

function createPool(connUrl) {
  let safeConn = connUrl;
  try {
    const u = new URL(connUrl);
    if (u.searchParams.get("sslmode") === "require") {
      u.searchParams.delete("sslmode");
      safeConn = u.toString();
    }
  } catch {
    // Keep as-is
  }
  const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
  const isLocal = connUrl.includes("localhost") || connUrl.includes("127.0.0.1");
  return new pg.Pool({
    connectionString: safeConn,
    ssl: isLocal
      ? false
      : caCert
        ? { rejectUnauthorized: true, ca: caCert }
        : { rejectUnauthorized: false },
    max: 1,
    connectionTimeoutMillis: 12_000,
  });
}

const DB01_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE TABLE IF NOT EXISTS vault_credentials (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  masked_value TEXT NOT NULL,
  last_verified TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  encrypted_secret JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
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
`;

const DB02_SQL = `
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
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS idx_managed_repos_enabled
  ON managed_repos (enabled, updated_at DESC);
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
CREATE INDEX IF NOT EXISTS idx_automation_runs_user_created
  ON automation_runs (user_id, created_at DESC);
`;

async function migrateTarget(label, connUrl, sql) {
  if (!connUrl) {
    console.log(`[skip] ${label}: no URL configured`);
    return;
  }
  const pool = createPool(connUrl);
  try {
    await pool.query(sql);
    const u = new URL(connUrl);
    console.log(`[ok] ${label} migrated -> ${u.hostname}${u.pathname}`);
  } finally {
    await pool.end();
  }
}

async function main() {
  const db01Url = process.env.AUTH_DATABASE_URL || process.env.DATABASE_URL;
  const db02Url = process.env.GITHUB_DATABASE_URL || process.env.DATABASE_URL;
  const db03Url = process.env.JOBS_DATABASE_URL || process.env.DATABASE_URL;

  const baseSchemaPath = path.join(process.cwd(), "db", "schema.sql");
  const fullSql = fs.readFileSync(baseSchemaPath, "utf8");
  const db03Extra = `
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_account ON oauth_tokens (user_id, gmail_account_id);
    ALTER TABLE mail_automation_settings ADD COLUMN IF NOT EXISTS approval_mode TEXT NOT NULL DEFAULT 'manual';
    ALTER TABLE internship_opportunities ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending';
    ALTER TABLE mail_runs ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '';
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
  `;

  await migrateTarget("DB-01 (Identity + Vault + Copilot)", db01Url, DB01_SQL);
  await migrateTarget("DB-02 (GitHub Maintainer)", db02Url, DB02_SQL);
  await migrateTarget("DB-03 (Jobs, Resumes & Mail)", db03Url, `${fullSql}\n${db03Extra}`);
}

main().catch((err) => {
  console.error("Split migration failed:", err.message);
  process.exit(1);
});
