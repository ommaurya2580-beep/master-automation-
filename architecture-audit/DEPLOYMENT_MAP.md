# Deployment Map & Infrastructure Boundaries

## 1. Deployment Verification Method

Deployment facts below combine:
- Direct inspection of `vercel.json`, `.github/workflows/*.yml`, `docker-compose.yml`, `services/*/Dockerfile`, and local `.env` key structure.
- Read-only queries against Vercel MCP metadata for project `cadence-automation` (`prj_k5GNsU9AU35HHJneETIhoypN9jAm`, team `team_4OXUKTPfbTKX54fXqZuYPdUp`).

External provider dashboards that are **not** accessible through local repo files or Vercel MCP (specifically Aiven Console metrics, `cron-job.org` runtime schedule/history, Firebase Console quotas, and whether the Chrome extension is published) are explicitly marked **UNVERIFIED**.

---

## 2. Important Clarification: Vercel Project vs Multi-Service Config

`vercel.json` uses Vercel's `"services"` mode (`$schema: https://openapi.vercel.sh/vercel.json`):
- There are **NOT** 7 separate Vercel projects or separate Vercel accounts in the current deployment.
- Instead, **1 Vercel project (`cadence-automation`)** builds **7 separate install/runtime units** from one repository (`main` branch on `ommaurya2580-beep/master-automation-`).
- Internal communication between `gateway` and downstream services uses Vercel Service Bindings (`"type": "service"`, `"format": "url"`) which resolve dynamically at runtime inside functions via injected environment variables (`AUTH_VAULT_URL`, `GITHUB_SERVICE_URL`, `JOBS_MAIL_URL`, `COPILOT_URL`, `SLM_URL`, `SLM_ROUTER_URL`).

---

## 3. Complete Deployment Table

| Component | Classification | Platform | Project / Instance | Root Directory | Runtime | Deployment URL / Endpoint | Status Evidence |
|---|---|---|---|---|---|---|---|
| **Next.js Frontend (`web`)** | Vercel Service (Public via `/(.*)`) | Vercel | `cadence-automation` (`prj_k5GNsU9AU35HHJneETIhoypN9jAm`) | `apps/web` | Next.js (Node.js 26.x / Edge CDN) | `https://cadence-automation.vercel.app` (verified in Vercel `get_project`) | `READY` at commit `2ff1074` (`dpl_BZBkdm8Jb97GJXtxMQ4varBqkYa4`); note local HEAD `0fc5167` not yet in `list_deployments` top 5 or newer — Vercel production sync of `0fc5167` is **UNVERIFIED** |
| **API Gateway (`gateway`)** | Vercel Function (Public via `/api/(.*)`) | Vercel | Same (`cadence-automation`) | `gateway` | Serverless Fastify (`src/app.ts` default handler) | `https://cadence-automation.vercel.app/api/*` | Same deployment (`2ff1074`, `READY`) |
| **Auth Vault (`auth-vault`)** | Vercel Function (Internal Service Binding) | Vercel | Same (`cadence-automation`) | `services/auth-vault` | Serverless Fastify (`src/app.ts` default handler) | Internal `AUTH_VAULT_URL` binding (proxied via `/api/v1/auth/*` & `/api/v1/vault/*`) | Same deployment (`2ff1074`, `READY`) |
| **GitHub Maintainer (`github-maintainer`)** | Vercel Function (Internal Service Binding) | Vercel | Same (`cadence-automation`) | `services/github-maintainer` | Serverless Fastify (`src/app.ts` default handler) | Internal `GITHUB_SERVICE_URL` binding (proxied via `/api/v1/github/*`) | Same deployment (`2ff1074`, `READY`) |
| **Jobs, Resume & Mailer (`jobs-resume-mailer`)** | Vercel Function (Internal Service Binding) | Vercel | Same (`cadence-automation`) | `services/jobs-resume-mailer` | Serverless Fastify (`src/app.ts` default handler) | Internal `JOBS_MAIL_URL` binding (proxied via `/api/v1/jobs/*` & `/api/v1/mail/*`) | Same deployment (`2ff1074`, `READY`) |
| **Apply Copilot Runner (`apply-copilot-runner`)** | Vercel Function (Internal Service Binding) | Vercel | Same (`cadence-automation`) | `services/apply-copilot-runner` | Serverless Fastify (`src/app.ts` default handler) | Internal `COPILOT_URL` binding (proxied via `/api/v1/copilot/*`) | Same deployment (`2ff1074`, `READY`) |
| **AI SLM Router (`ai-slm-router`)** | Vercel Function (Internal Service Binding) | Vercel | Same (`cadence-automation`) | `services/ai-slm-router` | Serverless Fastify (`src/app.ts` default handler) | Internal `SLM_URL` / `SLM_ROUTER_URL` binding | Same deployment (`2ff1074`, `READY`) |
| **Primary PostgreSQL DB** | External Managed Database | Aiven Cloud | Host: `pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760` (`defaultdb`) | N/A | Persistent Managed PostgreSQL | `defaultdb` on Aiven Cloud (from local `.env`) | Local `.env` inspected; exact Vercel prod `DATABASE_URL` parity & live Aiven RAM usage metrics are **UNVERIFIED** (dashboard alert reported by user) |
| **Firebase Auth** | External Auth SaaS | Google Firebase | Configured via `FIREBASE_PROJECT_ID` in `.env` | N/A | Managed Identity SaaS | JWKS + Google Identity Toolkit | `.env` keys `[SET]`; live user count/quota **UNVERIFIED** |
| **GitHub Actions Cron #1** | External CI Scheduler | GitHub Actions | `ommaurya2580-beep/master-automation-` | `.github/workflows/cadence-scheduler.yml` | Ephemeral `ubuntu-latest` runner | Calls `${CADENCE_GATEWAY_URL}/api/v1/cron/tick` | Configured in repo (`*/5 * * * *`); actual Actions run success & repo secret presence **UNVERIFIED** |
| **GitHub Actions Cron #2** | External CI Scheduler | GitHub Actions | `ommaurya2580-beep/master-automation-` | `.github/workflows/daily-automation.yml` | Ephemeral `ubuntu-latest` runner | Calls `${CADENCE_GATEWAY_URL}/api/v1/cron/daily` | Configured in repo (`30 3 * * *`); actual execution status **UNVERIFIED** |
| **cron-job.org Job** | External HTTP Poller | cron-job.org | Referenced in prior session UI logs (`Cadence 24x7 GitHub Tick`, ID `9044261`) | External | External HTTP timer | Calls `https://cadence-automation.vercel.app/api/v1/cron/tick` | Referenced in session screenshots/history; current live interval & enabled state **UNVERIFIED** |
| **Redis** | Local Compose Only | None in Cloud | Not deployed (`docker-compose.yml` only) | `docker-compose.yml` (`redis:7-alpine`) | N/A in production | None (`ioredis`/`bullmq` absent in all `package.json`) | Confirmed NOT connected in production code |
| **AWS / Render / S3** | Optional / Unused Adapters | None Verified | `storage.ts` has SigV4 S3 helper (`STORAGE_DRIVER=s3`), not enabled in `.env` | `services/jobs-resume-mailer/src/storage.ts` | N/A | N/A | Confirmed inactive by `.env` and `.env.example` inspection |
| **Chrome Extension** | Browser Client | Local Chrome (MV3) | `Cadence Apply Copilot` | `apps/extension` | Chrome MV3 Extension | Talks to configured Deployment URL + `/api/v1/copilot/extension/*` | Source files present; store publication **UNVERIFIED** |

---

## 4. Vercel Protection & Build Configuration Notes

- **Vercel Deployment Protection:** Project metadata reports `"ssoProtection": { "enabled": true, "deploymentType": "all_except_custom_domains" }`. This means `cadence-automation.vercel.app` is reachable publicly, while preview/hash URLs require Vercel SSO unless bypassed.
- **Next.js Experimental Build Flag:** `apps/web/next.config.ts` sets `experimental: { cpus: 1 }` to reduce build-time CPU concurrency on small build containers.
- **Dockerfiles (`gateway/Dockerfile` & `services/*/Dockerfile`):** Present alongside `docker-compose.yml` for containerized local or VPS deployment, but Vercel builds directly from each directory's `package.json` and `entrypoint: "src/server.ts"` configured in `vercel.json`.
- **Billing / Usage Pause Status:** Vercel project details showed `latestDeployment.readyState: "READY"` at inspection time; historical CPU usage metrics or exact paused/unpaused billing cycle timestamps are **UNVERIFIED** via the `get_project` endpoint.
