# Database Architecture Audit

## 1. Provider & Instance Overview

Inspection of `.env`, `.env.example`, `db/schema.sql`, `scripts/db-init.mjs`, and all `services/*/src/pg-store.ts` files confirms:

- **Configured Database Providers:** **1 PostgreSQL provider** in production/staging configuration (**Aiven Cloud PostgreSQL**).
- **Database Hostname & Database Name (No Credentials Exposed):**
  - Host: `pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com`
  - Port: `28760`
  - Database: `defaultdb`
  - Schema: Default `public` schema (no explicit `CREATE SCHEMA` or multi-schema separation is used).
- **Local Development / Compose Provider:** `docker-compose.yml` defines a single local `postgres:16-alpine` container (`POSTGRES_DB: cadence`).
- **Multiple Pools ≠ Multiple Databases:** Although the codebase instantiates **4 separate `pg.Pool` objects** across 4 backend services, all 4 connect to the **exact same `process.env.DATABASE_URL`** (`defaultdb`).

---

## 2. Database Dependency Matrix

| Service | Code Module | `pg.Pool` Config | SSL Config | Schema Init Behavior | Tables Read / Written |
|---|---|---|---|---|---|
| **auth-vault** | `services/auth-vault/src/pg-store.ts` | `max: process.env.VERCEL ? 1 : 3`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 8_000` | `rejectUnauthorized: false` unless `DATABASE_CA_CERT` provided | `ensureSchema()` once per container (`!initPromise`) | `users`, `vault_credentials` |
| **github-maintainer** | `services/github-maintainer/src/pg-store.ts` | `max: process.env.VERCEL ? 1 : 3`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 8_000` | Same | `ensureSchema()` once per container (`!initPromise`) | `users`, `managed_repos`, `automation_runs` |
| **jobs-resume-mailer** | `services/jobs-resume-mailer/src/pg-store.ts` | `max: process.env.VERCEL ? 1 : 3`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 8_000` | Same | `ensureSchema()` once per container (`!initPromise`), ~15 `CREATE TABLE` + ~18 `ALTER TABLE` + index DDL statements | `users`, `role_profiles`, `internship_opportunities`, `mail_automation_settings`, `mail_runs`, `gmail_accounts`, `oauth_tokens`, `audit_logs`, `resumes`, `parsed_profiles`, `role_resume_mapping`, `companies`, `contacts`, `contact_sources`, `suppression_list`, `discovery_runs` |
| **apply-copilot-runner** | `services/apply-copilot-runner/src/pg-store.ts` | `max: process.env.VERCEL ? 1 : 3`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 8_000` | Same | `ensureSchema()` once per container (`!initPromise`) | `users`, `copilot_applications`, `copilot_pairing_tokens` |
| **gateway** | N/A | None | N/A | None | None |
| **ai-slm-router** | N/A | None | N/A | None | None |

> **Important Cross-Service Pool Fact:** Notice that in `apply-copilot-runner/src/pg-store.ts`, `copilot_applications` and `copilot_pairing_tokens` do not declare `REFERENCES users(id)` inside `pg-store.ts` `ensureSchema()` (unlike `db/schema.sql`), and all 4 services independently run `CREATE TABLE IF NOT EXISTS users (...)` + `ON CONFLICT (id) DO NOTHING` (`ensureUserRow`).

---

## 3. Complete Table, Column Type & Index Inventory (`db/schema.sql` & `pg-store.ts`)

Total unique tables across `db/schema.sql` and all 4 `pg-store.ts` files: **20 tables**.

| Table Name | Owner Service | Primary Key | Foreign Keys / Constraints | Special Columns (`JSONB` / `BYTEA`) | Declared Indexes |
|---|---|---|---|---|---|
| `users` | Shared (`auth-vault` + auto-seeded by others) | `id` | `email UNIQUE` | — | PK & `email` unique index |
| `vault_credentials` | `auth-vault` | `(user_id, id)` | `user_id -> users(id) ON DELETE CASCADE` | `scopes JSONB`, `encrypted_secret JSONB` | Composite PK `(user_id, id)` |
| `managed_repos` | `github-maintainer` | `(user_id, id)` | `user_id -> users(id) ON DELETE CASCADE` | `schedule_times JSONB`, `rules JSONB`, `latest_patch JSONB`, `sample_source TEXT` | Composite PK `(user_id, id)` *(No index on `enabled`!)* |
| `automation_runs` | `github-maintainer` | `id` | `user_id -> users(id) ON DELETE CASCADE` | — | `idx_automation_runs_user_created (user_id, created_at DESC)` |
| `role_profiles` | `jobs-resume-mailer` | `(user_id, id)` | `user_id -> users(id) ON DELETE CASCADE` | `keywords JSONB`, `required_skills JSONB`, `parsed_profile JSONB`, `schedule_times JSONB`, **`pdf_bytes BYTEA`** | Composite PK `(user_id, id)` |
| `resumes` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE` | **`pdf_bytes BYTEA`** | `idx_resumes_user_created (user_id, created_at DESC)` |
| `parsed_profiles` | `jobs-resume-mailer` | `id` | `resume_id -> resumes(id) ON DELETE CASCADE (UNIQUE)`, `user_id -> users(id) ON DELETE CASCADE` | `education JSONB`, `skills JSONB`, `experience JSONB`, `projects JSONB` | Unique `(resume_id)` |
| `role_resume_mapping` | `jobs-resume-mailer` | `id` | `UNIQUE(user_id, role_id)`, `resume_id -> resumes(id) ON DELETE RESTRICT`, FK `(user_id, role_id) -> role_profiles(user_id, id) ON DELETE CASCADE` | — | Unique `(user_id, role_id)` |
| `companies` | `jobs-resume-mailer` | `id` | `normalized_domain UNIQUE` (shared global company registry) | `metadata JSONB` | `idx_companies_next_scan (status, next_scan_at)` |
| `internship_opportunities` | `jobs-resume-mailer` | `(user_id, id)` | `user_id -> users(id) ON DELETE CASCADE` | `tech_stack JSONB`, `tailored_resume JSONB`, `email_draft JSONB`, `source_references JSONB`, `match_breakdown JSONB` | `idx_opp_user_job_hash UNIQUE (user_id, job_hash) WHERE job_hash <> ''` |
| `contacts` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `company_id -> companies(id) ON DELETE CASCADE`, `UNIQUE (user_id, email)` | `verification_details JSONB` | `idx_contacts_user_company (user_id, company_id)` |
| `contact_sources` | `jobs-resume-mailer` | `id` | `contact_id -> contacts(id) ON DELETE CASCADE` | — | PK `(id)` |
| `suppression_list` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `UNIQUE (user_id, email)` | — | `idx_suppression_user_domain (user_id, domain)` |
| `discovery_runs` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE` | `errors JSONB` | `idx_discovery_runs_user_created (user_id, created_at DESC)` |
| `mail_automation_settings` | `jobs-resume-mailer` | `user_id` | `user_id -> users(id) ON DELETE CASCADE` | `global_schedule_times JSONB` | PK `(user_id)` |
| `mail_runs` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE` | — | `idx_mail_runs_user_created (user_id, created_at DESC)` |
| `gmail_accounts` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE`, `UNIQUE (user_id, email)` | — | Unique `(user_id, email)` |
| `oauth_tokens` | `jobs-resume-mailer` | `id` | `gmail_account_id -> gmail_accounts(id) ON DELETE CASCADE`, `user_id -> users(id) ON DELETE CASCADE` | `scopes JSONB` | PK `(id)` *(No index on `gmail_account_id` or `user_id`)* |
| `audit_logs` | `jobs-resume-mailer` | `id` | `user_id -> users(id) ON DELETE CASCADE` | `details JSONB` | `idx_audit_logs_user_created (user_id, created_at DESC)` |
| `copilot_applications` | `apply-copilot-runner` | `(user_id, id)` | `user_id -> users(id)` in `schema.sql` (omitted in `pg-store.ts`) | `screening_questions JSONB` | Composite PK `(user_id, id)` |
| `copilot_pairing_tokens` | `apply-copilot-runner` | `token` | `user_id -> users(id)` in `schema.sql` (omitted in `pg-store.ts`) | — | PK `(token)` |

*(Note: Count is 21 tables total if `role_profiles` + `resumes` + all Phase P1–P3 tables are counted individually — let's list the exact count: 1 shared `users` + 1 `vault_credentials` + 2 GitHub + 15 Jobs/Mail + 2 Copilot = **21 distinct tables**!)*

---

## 4. Database Risk & Bottleneck Audit (Evidence-Based)

1. **Connection Multiplication Without PgBouncer (CONFIRMED):**
   - Each of the 4 database-connected services creates its own `pg.Pool({ max: 1 })` per Vercel serverless container instance (`pg-store.ts` in all 4 services).
   - No `pgbouncer=true` / pooled connection endpoint is configured in `.env` (`port: 28760` direct Postgres).
   - When the frontend executes `hydrateFromGateway` (firing 14 authenticated endpoints + health probe concurrently), multiple Vercel lambda containers across all 4 services can open parallel direct SSL connections simultaneously toward Aiven Free Tier's `max_connections = 20` limit.
2. **Repeated Runtime DDL (`ensureSchema()`) on Every Cold Start (CONFIRMED):**
   - Instead of relying solely on `scripts/db-init.mjs` at deploy time, every `pg-store.ts` executes a large multi-statement DDL batch (`CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`) upon the first query in every new serverless container (`services/jobs-resume-mailer/src/pg-store.ts:437-690`, `services/github-maintainer/src/pg-store.ts:127-198`, `services/auth-vault/src/pg-store.ts:157-190`, `services/apply-copilot-runner/src/pg-store.ts:79-119`).
   - Concurrent cold starts across services serialize or contend on PostgreSQL catalog locks (`users` table and `ALTER TABLE` locks).
3. **Expensive `SELECT *` on High-Frequency Cron Path (CONFIRMED):**
   - `services/github-maintainer/src/pg-store.ts:250-256` (`listAllEnabledRepos()`) executes `SELECT * FROM managed_repos WHERE enabled = TRUE ORDER BY updated_at DESC` on every `/repos/cron-tick`.
   - Even when `dueCount === 0`, PostgreSQL reads and serializes `sample_source TEXT`, `rules JSONB`, and `latest_patch JSONB` for every enabled repository across all users.
   - `managed_repos` also has no partial/composite index on `(enabled, updated_at DESC)`.
4. **PDF Binary Storage Inside PostgreSQL `BYTEA` (CONFIRMED):**
   - `role_profiles.pdf_bytes` and `resumes.pdf_bytes` store full PDF buffers (up to 5 MB per file in `pdf-parser.ts`) inside PostgreSQL tables (`storage.ts` defaults to `"pg"` whenever `STORAGE_DRIVER=s3` is unset).
   - Furthermore, uploading and mapping a resume via legacy/normalized paths can store PDF bytes across `resumes` and `role_profiles`.
5. **Missing Connection Closure / Lambda Freeze Behavior (CONFIRMED):**
   - `idleTimeoutMillis: 10_000` closes idle pool clients after 10 seconds if the Node event loop remains awake, though in frozen Vercel serverless containers sockets can hang half-open until server-side `idle_in_transaction`/TCP timeout reaps them.
