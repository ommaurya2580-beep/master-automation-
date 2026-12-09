-- Cadence Multi-User SaaS Schema (100% Free Tier: Aiven PostgreSQL + Firebase Auth)
-- Run this once against your Aiven PostgreSQL database (or let services auto-create tables on boot).

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, -- Firebase UID or local user ID
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  encrypted_secret JSONB NOT NULL, -- { iv, tag, ciphertext } AES-256-GCM
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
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

CREATE TABLE IF NOT EXISTS role_profiles (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_name TEXT NOT NULL,
  keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  resume_file_name TEXT NOT NULL,
  resume_size_kb INTEGER NOT NULL DEFAULT 0,
  resume_updated_at TEXT NOT NULL,
  pdf_bytes BYTEA, -- Stores actual PDF binary in Aiven free 5GB Postgres (no paid S3/Firebase Blaze needed)
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS internship_opportunities (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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

ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS maintenance_mode TEXT NOT NULL DEFAULT 'replace-fix';
ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS custom_prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS schedule_times JSONB NOT NULL DEFAULT '["09:00"]'::jsonb;
ALTER TABLE managed_repos ADD COLUMN IF NOT EXISTS schedule_tz_offset INTEGER NOT NULL DEFAULT -330;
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

CREATE INDEX IF NOT EXISTS idx_automation_runs_user_created
  ON automation_runs (user_id, created_at DESC);
