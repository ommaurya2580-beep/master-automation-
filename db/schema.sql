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

CREATE INDEX IF NOT EXISTS idx_mail_runs_user_created
  ON mail_runs (user_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created
  ON audit_logs (user_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_resumes_user_created
  ON resumes (user_id, created_at DESC);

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
