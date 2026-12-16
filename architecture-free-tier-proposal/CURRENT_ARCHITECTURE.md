# Current As-Is Architecture (Verified Codebase Baseline)

> **Audit Basis:** Direct inspection of the repository at commit `0fc5167`, `.env` variable keys/hostnames (no secrets exposed), `vercel.json`, `db/schema.sql`, `.github/workflows/*.yml`, and read-only Vercel MCP project metadata (`prj_k5GNsU9AU35HHJneETIhoypN9jAm`). Zero code or configuration was altered.

---

## 1. System Overview

Cadence is currently implemented as **7 Vercel deployable units** inside **1 Vercel project (`cadence-automation`)**, backed by **1 shared Aiven PostgreSQL instance (`defaultdb`)**, **Firebase Authentication**, and **Chrome Extension (`apps/extension`)**:

| Component | Repository Path | Runtime & Tech | Current Host / Binding | Database / Store | Verified Code Roles |
|---|---|---|---|---|---|
| `web` | `apps/web` | Next.js + React + TS (all 5 pages use `"use client"`) | Vercel (`/(.*)` rewrite) | Browser `localStorage` | UI Dashboard (`/`, `/github`, `/internships`, `/copilot`, `/architecture`), Firebase Auth client SDK |
| `gateway` | `gateway` | Node 26.x + Fastify + `jose` + `@fastify/cors` | Vercel (`/api/(.*)` rewrite) | In-memory IP `Map` rate limiter | Verifies HS256 JWT or Firebase RS256 JWKS, forwards `x-user-id` + `x-internal-secret` over HTTP, handles `/api/v1/cron/tick` & `/api/v1/cron/daily` |
| `auth-vault` | `services/auth-vault` | Node 26.x + Fastify + `pg` + `node:crypto` | Vercel (`AUTH_VAULT_URL`) | Aiven PG (`Pool #1`, `max: 1` on Vercel) | HS256 auth fallback, `ensureExternalUser`, AES-256-GCM credential encryption (`users`, `vault_credentials`) |
| `github-maintainer` | `services/github-maintainer` | Node 26.x + Fastify + `pg` | Vercel (`GITHUB_SERVICE_URL`) | Aiven PG (`Pool #2`, `max: 1` on Vercel) | GitHub OAuth, repo CRUD, `/repos/cron-tick` & `/repos/scan`, AST/SLM code patching, commits/PRs (`managed_repos`, `automation_runs`) |
| `jobs-resume-mailer` | `services/jobs-resume-mailer` | Node 26.x + Fastify + `pg` + `nodemailer` + `pdf-parse` | Vercel (`JOBS_MAIL_URL`) | Aiven PG (`Pool #3`, `max: 1` on Vercel) | Gmail OAuth2 & token refresh, PDF security check & hybrid parse, Role-Resume map, ATS/feed crawler, dedup, weighted match, 6-state MX check, MIME PDF sending (15 tables + `pdf_bytes BYTEA`) |
| `apply-copilot-runner` | `services/apply-copilot-runner` | Node 26.x + Fastify + `pg` | Vercel (`COPILOT_URL`) | Aiven PG (`Pool #4`, `max: 1` on Vercel) | Extension pairing tokens & assisted apply queue (`copilot_applications`, `copilot_pairing_tokens`) |
| `ai-slm-router` | `services/ai-slm-router` | Node 26.x + Fastify | Vercel (`SLM_URL`, `SLM_ROUTER_URL`) | Stateless (none) | Groq multi-key rotation (`GROQ_API_KEYS`), Gemini fallback (`GEMINI_API_KEY`), Ollama option, AST rule fallback |
| `Cadence Apply Copilot` | `apps/extension` | Chrome MV3 Extension (Vanilla JS) | Browser extension (Store status **UNVERIFIED**) | `chrome.storage.local` | Reads `/api/v1/copilot/extension/queue` via `X-Pairing-Token`, detects CAPTCHA/verification DOM elements, posts `/extension/report` |

---

## 2. Current Scheduling, Infrastructure & Storage Reality

- **Schedulers:** `.github/workflows/cadence-scheduler.yml` runs every 5 minutes (`*/5 * * * *`) -> `POST /api/v1/cron/tick`. `.github/workflows/daily-automation.yml` runs once daily (`30 3 * * *` / 09:00 IST) -> `POST /api/v1/cron/daily`. Prior session logs also reference an external `cron-job.org` monitor (`9044261`) targeting `/api/v1/cron/tick` (**current live status UNVERIFIED**). Vercel `vercel.json` defines zero native crons.
- **Redis / Workers:** `docker-compose.yml` declares `redis:7-alpine` for local containers only. **Zero Node packages (`package.json`) depend on `ioredis` or `bullmq`**, and zero background worker daemons exist in cloud runtime.
- **Database:** Local `.env` connects directly over SSL to `pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760/defaultdb` (no PgBouncer pooler configured).
- **PDF Storage:** `services/jobs-resume-mailer/src/storage.ts` includes an S3 SigV4 adapter, but because `STORAGE_DRIVER=s3` is unset, `resolveStorageDriver()` defaults to `"pg"` and stores up to 5 MB PDF buffers in `resumes.pdf_bytes` and `role_profiles.pdf_bytes`.
- **Latest Deployment Drift:** Vercel MCP (`list_deployments`) records `2ff1074` as the latest `READY` deployment; local HEAD `0fc5167` (Phase P3) deployment state is **UNVERIFIED**.
