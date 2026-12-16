# Safe Phased Migration Roadmap (Zero-Downtime Cutover)

> **Golden Migration Rule:** Never disable or delete existing production (`Vercel` + `Aiven` + `.github/workflows/*.yml`) until every replacement component is deployed, data-migrated, verified in staging, and parity-tested.

---

### Phase 1: Existing Project Audit & Backup
- Audit baseline committed in `architecture-audit/` & `architecture-free-tier-proposal/`.
- Take full baseline `pg_dump` snapshot of existing Aiven `defaultdb` (including `users`, `vault_credentials`, `managed_repos`, `resumes.pdf_bytes`, `mail_runs`, etc.).

### Phase 2: AWS EC2 Capacity Verification & Account Checks
- Verify AWS account creation date (12-month legacy 750h pool vs post-July 2025 credit pool), available Free Tier instance type (`t3.micro`/`t2.micro` in `ap-south-1`), public IPv4 billing status, and setup `$0.00` AWS Billing Alarm before creating EC2-01/EC2-02.
- Verify Cloudflare R2 activation and domain DNS setup (`app.<domain>`, `api.<domain>`).

### Phase 3: Firebase Authentication & Security Validation
- Confirm Firebase Spark configuration, keep Google & Email Sign-In authorized domains updated for BOTH existing `cadence-automation.vercel.app` and future Cloudflare domain.
- Validate `FIREBASE_PROJECT_ID` JWKS / optional `firebase-admin` service-account verification and App Check setup on staging.

### Phase 4: Database Separation, Migrations & Backup Automation
- Provision **Neon DB-01 (Identity + Copilot)** and **Neon DB-02 (GitHub)** using Neon pooled connection strings; keep **Aiven DB-03** (or create Staging branch first).
- Replace runtime `ensureSchema()` with idempotent migration scripts; add missing indexes (`managed_repos(enabled, updated_at DESC)`, `oauth_tokens`, partial opp indexes).
- Copy domain subsets cleanly from baseline `pg_dump` (`users`+`vault_credentials`+`copilot_*` -> DB-01; `managed_repos`+`automation_runs` -> DB-02), keeping existing Aiven tables intact during parallel verification.

### Phase 5: AWS `EC2-01` API Gateway & Auth Vault Deployment
- Provision `EC2-01` (with `2 GB` swapfile), install Docker + Nginx + Cloudflare Origin CA SSL cert.
- Deploy `gateway` + `auth-vault` with Redis-ready rate limiter, circuit breakers, request IDs, and strict `x-internal-secret` enforcement. Test `/health` & Firebase token validation at `https://api.<domain>/health`.

### Phase 6: Render API Deployments (`Render 01–05`) & Code Refactor
- Refactor services so HTTP handlers perform CRUD + validation + queue enqueue ONLY (no heavy AST/crawling/PDF parsing/SMTP inline).
- Deploy **Render 05 (Staging)** first against Neon Staging Branch and verify `scripts/test-phase*.mjs`; then deploy `Render 01–04` (or keep consolidated if single-account policy prefers).

### Phase 7: Redis + BullMQ Setup on `EC2-02`
- Provision `EC2-02` (`2 GB` swapfile, private SG / TLS-WireGuard link to `EC2-01`), launch `redis:7-alpine` with `--appendonly yes --maxmemory 200mb --maxmemory-policy noeviction` + strong password.
- Initialize the 6 BullMQ queues (`github-maintenance`, `job-discovery`, `email-outreach`, `resume-processing`, `ai-processing`, `copilot-tasks`) + DLQ logging.

### Phase 8: Background Worker Migration (Including Mail P4–P5)
- Deploy **Central Scheduler** + consolidated **BullMQ Workers** (`github`, `discovery`, `resume`, `ai`, `email` with `MANUAL/AUTO/PAUSE` & 12-check gate) onto `EC2-02`.
- Keep `.github/workflows/cadence-scheduler.yml` disabled on staging tests while verifying `EC2-02` scheduler executes IST slots accurately with `claimAutoSlot` idempotency.

### Phase 9: Cloudflare R2 Migration
- Add `S3_ENDPOINT` support to `services/jobs-resume-mailer/src/storage.ts`.
- Configure presigned R2 uploads/downloads; run a one-time backfill script copying existing `resumes.pdf_bytes` / `role_profiles.pdf_bytes` from Aiven DB-03 -> Cloudflare R2 `resumes/{userId}/{resumeId}/original.pdf`, verify SHA-256 checksums match, and only afterward clear legacy `BYTEA` columns & reclaim space.

### Phase 10: Cloudflare Frontend Migration & Extension Update
- Add `output: "export"` to `apps/web/next.config.ts`, optimize `hydrateFromGateway` to lazy-load workspace tabs, build & deploy to **Cloudflare Pages** pointing `NEXT_PUBLIC_GATEWAY_URL=https://api.<domain>`.
- Update `apps/extension/manifest.json` `host_permissions` (`https://api.<domain>/*`) and fix `content.js:39`.

### Phase 11: UptimeRobot Monitoring & Sentry Alerts
- Configure UptimeRobot Free 5-min monitors on lightweight DB-free `/health` endpoints + email alerts + Sentry SDK on EC2/Render.

### Phase 12: Multi-User Load & Chaos Testing
- Run staged load tests (`10 -> 25 -> 50 -> 100` VUs) against Staging; test Render wakeups, Redis restart AOF recovery, OAuth refresh under load, and verify zero duplicate emails or commits.

### Phase 13: Production Cutover
- Update OAuth redirect URIs (Google Cloud Console + GitHub OAuth App) to include `https://api.<domain>/api/v1/.../oauth/callback`.
- Cut DNS/traffic from Vercel UI to Cloudflare Pages + `EC2-01`/`EC2-02`; pause Vercel cron triggers once `EC2-02` scheduler is verified live for 48 hours.

### Phase 14: Vercel API Dependency Removal
- Archive/decommission legacy `.github/workflows/cadence-scheduler.yml`, `cron-job.org` job, and Vercel backend services cleanly after 7 days of stable production monitoring.
