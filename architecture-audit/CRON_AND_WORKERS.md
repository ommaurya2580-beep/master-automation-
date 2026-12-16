# Cron & Background Automation Audit

## 1. Summary of Scheduling & Worker State

- **Vercel Native Crons:** None (`vercel.json` has **no** `"crons"` array configured).
- **Configured Repository Schedulers (GitHub Actions):** 2 scheduled workflows inside `.github/workflows/`.
- **External Pollers:** `cron-job.org` job referenced in earlier session history (`Cadence 24x7 GitHub Tick`, ID `9044261`), whose current live cadence and enabled/disabled state are **UNVERIFIED**.
- **Dedicated Background Workers / Queues:** **NONE**. No Redis client, no BullMQ, no persistent polling worker daemon runs in production. `docker-compose.yml` declares a `redis:7-alpine` service, but no Node service installs or imports `ioredis` or `bullmq`.
- **Execution Model:** All cron work executes **synchronously inside Vercel serverless HTTP handlers** when external cron triggers hit `/api/v1/cron/tick` or `/api/v1/cron/daily`.

---

## 2. Complete Scheduling Table

| Job Name | Trigger Source | Schedule | Auth Mechanism | API Endpoint | Target Backend Service | Work Performed | Verification Status |
|---|---|---|---|---|---|---|---|
| **Cadence 24x7 GitHub Cron Tick** | `.github/workflows/cadence-scheduler.yml` | `*/5 * * * *` (Every 5 minutes) + `workflow_dispatch` | `Authorization: Bearer ${CRON_SECRET}` | `POST /api/v1/cron/tick` | `gateway` -> `github-maintainer` (`POST /repos/cron-tick`) | Loads all enabled repos across all users (`listAllEnabledRepos`), evaluates IST time slots (`getDueSlotForRepo`), claims slot (`claimAutoSlot`), fetches PAT from `auth-vault`, calls `ai-slm-router /analyze-code`, commits/opens PR on GitHub | Configured in repo; live Actions run logs/secrets **UNVERIFIED** |
| **Cadence Daily Free Automation Cron** | `.github/workflows/daily-automation.yml` | `30 3 * * *` (Daily 03:30 UTC / 09:00 IST) + `workflow_dispatch` | `Authorization: Bearer ${CRON_SECRET}` | `POST /api/v1/cron/daily` | `gateway` -> `auth-vault` (`/vault/internal/users`), `github-maintainer` (`/repos/scan`), `jobs-resume-mailer` (`/discover` & `/send-batch`) | Loops through every user in `users` sequentially; runs scheduled GitHub repo scans, crawls internships, and dispatches up to `dailyCap: 15` emails synchronously | Configured in repo; live Actions run logs **UNVERIFIED** |
| **External HTTP Poller (`cron-job.org`)** | `cron-job.org` (`Cadence 24x7 GitHub Tick`, ID `9044261`) | External interval (referenced in conversation history) | `Authorization: Bearer <CRON_SECRET>` | `POST/GET /api/v1/cron/tick` | `gateway` -> `github-maintainer` (`POST /repos/cron-tick`) | Same `/repos/cron-tick` sweep | Referenced externally; live status, interval & active state **UNVERIFIED** |

---

## 3. Overlap, Idempotency, Locking & Retry Analysis

| Mechanism | `github-maintainer` (`/repos/cron-tick`) | `jobs-resume-mailer` (`/api/v1/cron/daily`) | Evidence |
|---|---|---|---|
| **Duplicate / Overlapping Schedules** | **Confirmed Overlap:** Both `cadence-scheduler.yml` (`*/5 * * * *`), `daily-automation.yml` (03:30 UTC), and potentially `cron-job.org` hit the same GitHub scan pipeline (`/repos/cron-tick` or `/repos/scan`). | Only `daily-automation.yml` triggers `/discover` and `/send-batch` daily at 03:30 UTC; user-configured per-role `schedule_times` & `global_schedule_times` in `mail_automation_settings` do **not** currently have an automatic cron tick loop dispatching them at their exact IST minute. | `.github/workflows/*.yml`, `gateway/src/app.ts:518-635`, `services/jobs-resume-mailer/src/app.ts` |
| **Job Locking & Idempotency** | **Atomic SQL Claim:** `claimAutoSlot()` runs `UPDATE managed_repos SET last_auto_slot = $3 WHERE user_id = $1 AND id = $2 AND COALESCE(last_auto_slot, '') <> $3 RETURNING id`. If two concurrent cron requests arrive at the same minute, only one wins the slot. Has 180-minute lookback window (`elapsedAfter <= 180`) plus `slotUtcMs + 90_000 >= repoUpdatedMs` guard. | **No Distributed Queue Lock:** `/api/v1/cron/daily` calls `/send-batch` sequentially per user; duplicate sends rely on filtering `mailStatus !== "sent"`, `suppression_list`, and `idx_opp_user_job_hash` rather than distributed job locks. | `services/github-maintainer/src/pg-store.ts:366-377`, `services/github-maintainer/src/app.ts:31-58`, `services/jobs-resume-mailer/src/app.ts:1473-1499` |
| **Retry & Dead Letter Queue** | No automatic queue retry or Dead Letter Queue; failed commits/scans log `status: 'error'` or `'skipped'` in `automation_runs`. | OAuth 401 token expiry automatically retries **once** after refresh (`ensureFreshOAuthAccessToken`); network/SMTP errors log `status: 'error'` in `mail_runs` and loop continues (`try/catch` ignores batch throw at `jobs-resume-mailer/src/app.ts:1489`). No exponential backoff queue or DLQ exists. | `services/github-maintainer/src/app.ts:671-760`, `services/jobs-resume-mailer/src/app.ts:1485-1492` |
| **Multi-User Synchronous Fan-Out Risk** | `listAllEnabledRepos()` loads all enabled repos across **all users** in one array and processes due repos sequentially (`for (const { repo, dueSlot } of dueEntries)`) inside a single serverless HTTP request. | `POST /api/v1/cron/daily` iterates **all users** sequentially in a `for (const uid of userIds)` loop (`gateway/src/app.ts:575-632`), running `/repos/scan` + `/discover` + `/send-batch` synchronously. As users grow, this will exceed serverless execution timeouts (Vercel Hobby default 300s max). | `services/github-maintainer/src/app.ts:897-940`, `gateway/src/app.ts:551-635` |
