# Current Architecture Problems (Code-Verified Audit)

Every problem below is separated strictly into **Confirmed (Code/Config Verified)**, **Potential Under Load**, and **Unverified Account Metrics**.

---

## 1. Vercel Serverless & Frontend Invocation Problems (Confirmed)

| Reported Issue | Status | Actual Code / Config Evidence | Technical Root Cause |
|---|---|---|---|
| **Multiple serverless functions in 1 project** | Confirmed | `vercel.json:3-97` | Defines 7 build/deployment scopes (`web`, `gateway`, 5 backend services) inside **1 Vercel Hobby account** (`4 hrs Active CPU/mo` limit). |
| **API Gateway HTTP proxy overhead** | Confirmed | `gateway/src/app.ts:197-269,437-508` | Browser requests hit `gateway`, which authenticates and issues another HTTPS request via Vercel Service Bindings to downstream lambdas, creating double cold starts & JSON serialization CPU. |
| **Cold starts & Active CPU drain** | Confirmed | `.github/workflows/cadence-scheduler.yml:5`, `gateway/src/app.ts:519-548` | Every 5 minutes (~8,640/mo) plus any external `cron-job.org` poller wakes `gateway` + `github-maintainer` even when `dueCount === 0`. |
| **Excessive frontend parallel API calls** | Confirmed | `apps/web/src/components/providers/app-provider.tsx:604-725` | `hydrateFromGateway()` launches **14 concurrent API calls + `/api/v1/gateway/health` (which probes 5 downstream `/health` endpoints)** simultaneously on login/load = ~20 backend invocations per page boot. |
| **Background work mixed with user APIs** | Confirmed | `gateway/src/app.ts:551-635`, `services/jobs-resume-mailer/src/app.ts:1050-1230` | Multi-user loops (`/api/v1/cron/daily`), multi-source crawls (`/discover`), PDF parsing (`/resumes/upload`), and batch Gmail sends (`/send-batch`) execute synchronously inside HTTP request handlers. |

---

## 2. PostgreSQL & Storage Problems (Confirmed)

| Reported Issue | Status | Actual Code / Config Evidence | Technical Root Cause |
|---|---|---|---|
| **4 separate `pg.Pool` configs hitting 1 DB** | Confirmed | `services/{auth-vault,github-maintainer,jobs-resume-mailer,apply-copilot-runner}/src/pg-store.ts`, `.env` (`port: 28760`) | Each service opens an independent `Pool({ max: process.env.VERCEL ? 1 : 3 })` directly to Aiven Free (`max_connections: 20`, `1 GB RAM`, ~14–17 usable connections) without PgBouncer. |
| **Serverless connection exhaustion risk** | Confirmed | Concurrent lambda scaling + direct port `28760` | Concurrent hydration bursts or cron overlaps spawn parallel lambda replicas, each opening SSL DB connections. |
| **Runtime `ensureSchema()` execution** | Confirmed | `ensureSchema()` in all 4 `pg-store.ts` files (e.g., `jobs-resume-mailer/src/pg-store.ts:437-690`) | Every cold serverless container executes multi-statement `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE` / `CREATE INDEX` DDL before handling its first query. |
| **Unnecessary `SELECT *` & large JSONB** | Confirmed | `services/github-maintainer/src/pg-store.ts:250-256` | `listAllEnabledRepos()` runs `SELECT * FROM managed_repos WHERE enabled = TRUE` on every cron tick, transferring `sample_source TEXT`, `rules JSONB`, and `latest_patch JSONB` even when no commits are due. Missing index on `managed_repos(enabled)`. |
| **PDF `BYTEA` binary storage in DB** | Confirmed | `services/jobs-resume-mailer/src/storage.ts:92-95`, `pg-store.ts:457,560`, `db/schema.sql:62,231` | Because `STORAGE_DRIVER=s3` is unset, up to 5 MB PDFs are persisted inside `resumes.pdf_bytes` & `role_profiles.pdf_bytes` inside Aiven's 1 GB RAM / 1 GB disk allocation. |

---

## 3. Scheduling & Missing Infrastructure Gaps (Confirmed)

- **Overlapping Schedulers:** `cadence-scheduler.yml` (`*/5m`), `daily-automation.yml` (`30 3 * * *`), and historical `cron-job.org` references all trigger GitHub scans. Meanwhile, per-role `schedule_times` & `global_schedule_times` configured in `jobs-resume-mailer` have no independent minute scheduler yet.
- **Missing Async Infrastructure:** No production Redis instance, no `bullmq`, no dedicated worker pool, no Cloudflare R2 / S3 active bucket, no cross-instance Gateway rate-limiter store (currently in-memory `Map`), and no centralized error alerting (Sentry/UptimeRobot).
- **Security / Client Hygiene Gaps Found During Inspection:**
  1. `services/github-maintainer/src/app.ts:330` still uses wildcard `window.opener.postMessage(..., '*')`.
  2. `apps/extension/content.js:39` hardcodes `"app-201"` when reporting CAPTCHA pauses.
  3. `services/ai-slm-router/src/app.ts` lacks `x-internal-secret` verification on internal endpoints.
  4. `services/apply-copilot-runner/src/pg-store.ts` omits `REFERENCES users(id)` FKs present in `db/schema.sql`.

---

## 4. Unverified External Telemetry

- Exact live Aiven PostgreSQL memory percentage, peak simultaneous connection count, and historical OOM/low-memory log timestamps (external Aiven dashboard not accessible).
- Exact historical Vercel Active CPU breakdown per endpoint prior to current deployment status.
- Current live interval and active/paused status of `cron-job.org` job `9044261`.
