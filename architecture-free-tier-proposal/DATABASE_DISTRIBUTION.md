# Database Distribution & Optimization Plan

## 1. Honest Architectural Evaluation: Are 3 Separate Databases Necessary?

- **Code Reality Check:** Today, all 21 tables fit inside one Aiven Free DB (`defaultdb`) and are tiny in row count. **Strictly at 10–100 users, ONE well-indexed PostgreSQL database with PgBouncer and NO PDF `BYTEA` blobs handles the workload effortlessly** (~20–50 MB total data!).
- **Why 3 Domain Databases (`DB-01`, `DB-02`, `DB-03`) Can Still Work Cleanly:**
  - Cadence's services **already do NOT perform cross-domain SQL joins** (`auth-vault`, `github-maintainer`, `jobs-resume-mailer`, and `apply-copilot-runner` each already maintain isolated `pg-store.ts` repositories and exchange data via HTTP).
  - Splitting into 3 domain DBs isolates **connection limits, compute CU-hours, and blast radius** (e.g., an Aiven crawler load spike will never lock `auth-vault` or `github-maintainer`), **WITHOUT** violating multi-account free-tier limits because Neon (`DB-01` & `DB-02` = 2 projects inside ONE single Neon account since Neon Free allows **up to 100 projects**, **20 GB total across projects / 1 GB per project**) and existing Aiven (`DB-03`) stay 100% policy-compliant!
- **Decision Rule:** Put **DB-01 (Identity/Copilot)** + **DB-02 (GitHub)** as **2 projects inside 1 Neon account** (built-in **10,000 PgBouncer pooled connections** per project!), and keep **DB-03 (Jobs & Mail)** on your **existing Aiven PostgreSQL** (1 GB RAM, 20 max connections) — **do NOT create multiple Aiven accounts just for extra free instances**. (Alternatively, merge DB-01 + DB-02 into 1 Neon project if simplicity beats separation.)

---

## 2. Target Database Allocation & Connection Budget

| DB Name | Provider & Tier Limits | Hosting Services Connecting | Exact Tables Hosted | Pool Max Strategy (Safe Under Limits) |
|---|---|---|---|---|
| **DB-01: Identity & Copilot** | **Neon Free Project #1** (`1 GB` storage, `1 GB` RAM, `100 CU-h/mo`, **10,000 PgBouncer pooled conns**) | `auth-vault` (EC2-01), `apply-copilot-runner` (Render 03 / EC2-01), `ai-worker` (EC2-02 internal auth lookup) | `users`, `workspaces`, `workspace_members`, `vault_credentials`, `user_preferences`, `copilot_applications`, `copilot_pairing_tokens` *(add missing FK `user_id -> users(id)`!)* | Pooled connection string (`-pooler` Neon host): `auth-vault` `max: 5`, `apply-copilot` `max: 3` -> zero exhaustion risk |
| **DB-02: GitHub Maintenance** | **Neon Free Project #2** (`1 GB` storage, `1 GB` RAM, `100 CU-h/mo`, **10,000 PgBouncer pooled conns**) | `github-maintainer` API (Render 01 / EC2-01), `central-scheduler` & `github-worker` (EC2-02) | `users` *(lightweight Firebase UID mirror via `ensureUserRow`)*, `managed_repos`, `automation_runs`, `patch_history` *(optional audit split)* | Pooled connection string: API `max: 3`, Worker `max: 3`, Scheduler `max: 2` |
| **DB-03: Jobs, Resumes & Mail** | **Existing Aiven Free PG** (`1 GB RAM`, `1 vCPU`, `1 GB disk`, **`20` max connections**, ~14–17 usable after superuser reserve) | `jobs-resume-mailer` API (Render 02 / EC2-01), `central-scheduler`, `discovery-worker`, `resume-worker`, `ai-worker`, `email-worker` (EC2-02) | `users` *(mirror)*, `role_profiles`, `resumes` *(NO `pdf_bytes` BYTEA!)*, `parsed_profiles`, `role_resume_mapping`, `companies`, `internship_opportunities`, `contacts`, `contact_sources`, `suppression_list`, `discovery_runs`, `gmail_accounts`, `oauth_tokens`, `mail_automation_settings`, `mail_batches`, `email_drafts`, `mail_queue`, `mail_runs`, `audit_logs` | **Strict Total Cap `<= 12` connections across all clients!** API `max: 3` + Consolidated Worker Process `max: 6` + Scheduler `max: 2` = **11 max** (safely `< 14` usable!) |

> **CRITICAL Aiven Connection Budget Rule:** Notice why running the 5 EC2-02 BullMQ workers inside **1 consolidated worker runtime sharing 1 `pg.Pool({ max: 6 })` for DB-03** is essential! If you ran 5 separate Node processes each with `pool max: 5` + Render 02 `max: 5`, you would open `30` connections and crash Aiven's `20` connection cap!

---

## 3. Mandatory Schema, Index & Query Fixes

1. **Remove Runtime `ensureSchema()` From App Code:**
   - Replace per-cold-start DDL inside `pg-store.ts` with dedicated **deployment-time SQL migrations** (`scripts/migrate-db01.mjs`, `migrate-db02.mjs`, `migrate-db03.mjs`, or Prisma/node-pg-migrate). Runtime startup performs only a fast `SELECT 1` readiness check.
2. **Eliminate PDF `BYTEA` Storage & Column Bloat:**
   - Upload PDFs to **Cloudflare R2**; store only `storage_driver = 'r2'`, `storage_key`, `sha256_hash`, and `size_bytes` in `resumes`. Drop/nullify legacy `pdf_bytes BYTEA` after migrating existing rows to R2 (`RUN VACUUM FULL` on Aiven afterward to reclaim RAM/disk!).
3. **Fix `SELECT *` & Add Missing Indexes:**
   - **DB-02 (`managed_repos`):** Add `CREATE INDEX idx_managed_repos_enabled ON managed_repos (enabled, updated_at DESC);`. Scheduler query changes from `SELECT *` to `SELECT id, user_id, schedule_times, schedule_tz_offset, last_auto_slot, updated_at FROM managed_repos WHERE enabled = TRUE` (cuts payload per tick by ~95%).
   - **DB-03 (`oauth_tokens`, `internship_opportunities`):** Add `CREATE INDEX idx_oauth_tokens_account ON oauth_tokens (user_id, gmail_account_id);` and partial index on pending mail items.
4. **Multi-User & Workspace Tenant Isolation:**
   - Introduce `workspaces` and `workspace_members` tables in **DB-01** (`role: 'owner' | 'admin' | 'member'`) so every domain query scopes strictly by `(user_id, workspace_id)` verified upstream by `gateway` (no silent demo UID fallback!).
5. **Backups & Recovery:**
   - Neon Free includes automatic short-window point-in-time branch restore (**check exact Free retention window — typically 24h on Free**). Schedule automated daily `pg_dump` exports from a GitHub Actions workflow or EC2-02 cron -> encrypted gzip upload to a private Cloudflare R2 `cadence-backups/` prefix (kept well within 10 GB free!).
