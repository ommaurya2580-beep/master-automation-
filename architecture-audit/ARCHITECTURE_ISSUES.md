# Architecture Issues & Risks Register

Every item is categorized as **Confirmed**, **Potential**, or **Unverified** with exact repository/metadata evidence.

---

## 1. Confirmed Problems (Verified in Codebase / Configuration)

### CRITICAL Severity

1. **7 Serverless Units in 1 Vercel Hobby Account with High-Frequency Cron Polling**
   - **Evidence:** `vercel.json` defines 7 services; `.github/workflows/cadence-scheduler.yml` hits `/api/v1/cron/tick` every 5 minutes (`*/5 * * * *`); prior session logs show external `cron-job.org` polling `/api/v1/cron/tick`.
   - **Why it breaks:** Wakes `gateway` + `github-maintainer` lambdas continuously around the clock even when `dueCount === 0`, consuming Vercel Hobby's **4 CPU-hours/month Active CPU** quota and risking `DEPLOYMENT_PAUSED`.

2. **4 Separate `pg.Pool`s Directly Connected to One 1 GB / 20-Connection Aiven Database Without PgBouncer**
   - **Evidence:** `services/auth-vault/src/pg-store.ts`, `services/github-maintainer/src/pg-store.ts`, `services/jobs-resume-mailer/src/pg-store.ts`, `services/apply-copilot-runner/src/pg-store.ts` each open their own `new Pool()`; `.env` points to direct port `28760` (`pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com`).
   - **Why it breaks:** Serverless auto-scaling + parallel frontend calls multiply direct PostgreSQL backend connections against Aiven Free Tier's `max_connections = 20` and `1 GB RAM`, leading to low-memory pressure and connection exhaustion.

3. **Synchronous Multi-User Loops Inside Cron HTTP Handlers (`/api/v1/cron/daily` & `/repos/cron-tick`)**
   - **Evidence:** `gateway/src/app.ts:575-632` iterates every user sequentially calling `/repos/scan`, `/discover`, and `/send-batch`; `services/github-maintainer/src/app.ts:912-943` processes all due repos sequentially across all users in one HTTP request.
   - **Why it breaks:** No Redis/BullMQ queue exists (`bullmq`/`ioredis` absent from every `package.json`). Multi-user scale (100+ users) will exceed serverless request timeouts (300s max on Vercel Hobby) and drop partial executions.

### HIGH Severity

4. **Frontend Fires 15 Concurrent Requests (~20 Lambda Calls) on Login / Refresh**
   - **Evidence:** `apps/web/src/components/providers/app-provider.tsx:612-721` executes 14 `fetch` calls + `fetchGatewayHealth()` (which probes 5 downstream services) inside `hydrateFromGateway`.
   - **Why it breaks:** Triggers concurrent cold starts across all 6 backend lambdas and concurrent DB pool queries on every user sign-in or page reload.

5. **Runtime DDL Execution (`ensureSchema()`) on Every Cold Start**
   - **Evidence:** All 4 `pg-store.ts` files run `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` upon first query in every cold serverless container.
   - **Why it breaks:** Adds startup latency, CPU overhead, and PostgreSQL metadata lock contention during concurrent cold starts.

6. **`SELECT * FROM managed_repos WHERE enabled = TRUE` on Every Cron Tick**
   - **Evidence:** `services/github-maintainer/src/pg-store.ts:250-256` (`listAllEnabledRepos()`) fetches `sample_source TEXT`, `rules JSONB`, and `latest_patch JSONB` even when no slot is due (`dueCount === 0`), and `managed_repos` lacks an index on `enabled`.

7. **Raw PDF Binaries (`BYTEA`) Stored Inside PostgreSQL**
   - **Evidence:** `services/jobs-resume-mailer/src/storage.ts:92-95` defaults to `"pg"` because `STORAGE_DRIVER=s3` is unset; `resumes.pdf_bytes` and `role_profiles.pdf_bytes` store PDF buffers up to 5 MB inside Aiven's 1 GB RAM / 1 GB disk database.

8. **OAuth State Secret Fallback & Permissive `postMessage('*')` in GitHub OAuth**
   - **Evidence:**
     - `services/github-maintainer/src/app.ts:330` still executes `window.opener.postMessage({type:'cadence-oauth',provider:'github'}, '*')` (wildcard targetOrigin, whereas `jobs-resume-mailer` was tightened in P1 to `window.location.origin`).
     - `gateway/src/config.ts`, `services/github-maintainer/src/config.ts`, `services/jobs-resume-mailer/src/config.ts`, `services/apply-copilot-runner/src/config.ts` fall back to static dev strings if `INTERNAL_MESH_SECRET` is omitted locally/in preview, whereas only `auth-vault/src/config.ts` and `gateway/src/config.ts` throw when `VERCEL_ENV === "production"`.

### MEDIUM Severity

9. **Stateful In-Memory Rate Limiter on Serverless Gateway**
   - **Evidence:** `gateway/src/app.ts:297-314` uses `const hits = new Map()`. Each Vercel lambda replica maintains independent counters that reset on cold start.

10. **Chrome Extension Content Script Hardcodes Application ID `"app-201"`**
    - **Evidence:** `apps/extension/content.js:39` sends `reportToCadence("app-201", "paused-captcha", ...)` instead of the active queued `appId`.

11. **`ai-slm-router` Endpoints Do Not Validate `x-internal-secret`**
    - **Evidence:** `services/ai-slm-router/src/app.ts` relies on Gateway JWT guard for `/api/v1/slm/*`, but has no `x-internal-secret` preHandler hook on `/analyze-code`, `/parse-resume`, `/generate-email`.

12. **Vercel Production Deployment Lag vs Local `main` HEAD**
    - **Evidence:** Vercel MCP `list_deployments` shows latest deployment is `2ff1074` (`dpl_BZBkdm8Jb97GJXtxMQ4varBqkYa4`), whereas local `git log` HEAD is `0fc5167` (Phase P3). Push/deploy state of `0fc5167` is **UNVERIFIED**.

---

## 2. Potential Problems (Expected Under Multi-User / Scaling Load)

1. **Mail Automation Per-Role Schedules Not Dispatched Independently:** Users can configure per-role `schedule_times` and `global_schedule_times` in `role_profiles` / `mail_automation_settings`, but only one fixed `daily-automation.yml` (03:30 UTC) calls `/api/v1/cron/daily`; there is no `/mail/cron-tick` equivalent yet (planned in Phase P5).
2. **Duplicate AI Email Copy:** `services/ai-slm-router/src/app.ts:113-142` (`/generate-email`) returns a fixed template string without calling Groq/Gemini or Phase P4 fact-validation/lock yet.
3. **Cross-Tenant `apply-copilot-runner` Fallback:** `getUserId()` defaults to `"usr_01_om_maurya"` if `x-user-id` is missing (`apply-copilot-runner/src/app.ts:15-18`, `github-maintainer`, `jobs-resume-mailer`). Note Gateway sets `x-user-id` for authenticated requests and `preHandler` rejects forged `x-user-id` without `x-internal-secret`, but calling internal routes without either header falls back to the demo UID.
4. **Database Schema Drift Across Services:** `apply-copilot-runner/src/pg-store.ts` lacks foreign key constraints (`REFERENCES users(id)`) in its `ensureSchema()` compared to `db/schema.sql`.

---

## 3. Unverified Items (External Dashboards Inaccessible)

- Live Aiven PostgreSQL memory %, connection count peak, and disk usage (`pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com`).
- Live `cron-job.org` schedule interval and active/paused toggle for job `9044261`.
- GitHub repository Actions secrets (`CADENCE_GATEWAY_URL`, `CRON_SECRET`) and actual workflow run history.
- Historical Vercel Hobby billing cycle usage chart / exact Active CPU seconds consumed prior to current `READY` state (`latestDeployment` queried via MCP).
- Whether Chrome Extension (`apps/extension`) is installed/actively used in production browsers.
