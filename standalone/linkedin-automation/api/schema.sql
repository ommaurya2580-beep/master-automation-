-- Standalone LinkedIn Automation PostgreSQL Schema (Dedicated Neon DB)
-- 100% isolated from existing Cadence databases.

CREATE TABLE IF NOT EXISTS li_users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  pairing_token_hash TEXT,
  extension_last_seen_at TIMESTAMPTZ,
  extension_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS li_profiles (
  user_id TEXT PRIMARY KEY REFERENCES li_users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  current_city TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  github_url TEXT NOT NULL DEFAULT '',
  portfolio_url TEXT NOT NULL DEFAULT '',
  college TEXT NOT NULL DEFAULT '',
  degree TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  graduation_year INTEGER,
  cgpa TEXT NOT NULL DEFAULT '',
  skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  experience_years NUMERIC(4,1) NOT NULL DEFAULT 0,
  notice_period_days INTEGER NOT NULL DEFAULT 0,
  work_authorization TEXT NOT NULL DEFAULT 'India',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS li_resumes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES li_users(id) ON DELETE CASCADE,
  role_label TEXT NOT NULL,
  file_name TEXT NOT NULL,
  keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL DEFAULT '',
  storage_url TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS li_answer_memory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES li_users(id) ON DELETE CASCADE,
  question_pattern TEXT NOT NULL,
  answer_value TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'text',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS li_schedules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES li_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  locations JSONB NOT NULL DEFAULT '[]'::jsonb,
  job_type TEXT NOT NULL DEFAULT 'INTERNSHIP',
  easy_apply_only BOOLEAN NOT NULL DEFAULT TRUE,
  date_posted TEXT NOT NULL DEFAULT 'PAST_24H',
  schedule_times_ist JSONB NOT NULL DEFAULT '["10:00","18:00"]'::jsonb,
  daily_apply_limit INTEGER NOT NULL DEFAULT 15,
  min_match_score INTEGER NOT NULL DEFAULT 60,
  mode TEXT NOT NULL DEFAULT 'ASSISTED',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_slot TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS li_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES li_users(id) ON DELETE CASCADE,
  linkedin_job_id TEXT NOT NULL,
  schedule_id TEXT,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  work_mode TEXT NOT NULL DEFAULT '',
  apply_type TEXT NOT NULL DEFAULT 'EASY_APPLY',
  job_url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  match_score INTEGER NOT NULL DEFAULT 0,
  matched_resume_id TEXT,
  matched_resume_name TEXT,
  status TEXT NOT NULL DEFAULT 'DISCOVERED',
  missing_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, linkedin_job_id)
);

CREATE TABLE IF NOT EXISTS li_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES li_users(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES li_jobs(id) ON DELETE CASCADE,
  linkedin_job_id TEXT NOT NULL,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  resume_id TEXT,
  resume_name TEXT,
  status TEXT NOT NULL,
  filled_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_jobs_user_status ON li_jobs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_li_apps_user_date ON li_applications(user_id, applied_at DESC);

ALTER TABLE li_schedules ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'LINKEDIN';
ALTER TABLE li_jobs ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'LINKEDIN';
ALTER TABLE li_applications ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'LINKEDIN';
ALTER TABLE li_jobs ADD COLUMN IF NOT EXISTS closes_at TEXT NOT NULL DEFAULT '';
