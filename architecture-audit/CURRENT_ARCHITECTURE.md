# Current Architecture & Service Inventory

## 1. Architectural Pattern

In repository code, Cadence is structured as an **API Gateway + 5 Fastify Backend Services + 1 Next.js Frontend + 1 Chrome Extension**:

- **Logical Separation vs Physical Infrastructure:** Each backend service (`auth-vault`, `github-maintainer`, `jobs-resume-mailer`, `apply-copilot-runner`, `ai-slm-router`) has its own directory, `package.json`, `tsconfig.json`, `Dockerfile`, and `src/server.ts`. However, in Vercel production (`vercel.json`), they are deployed inside **one unified Vercel project (`cadence-automation`)** as individual serverless HTTP handlers (`export default async function handler`), communicating with each other over internal HTTPS bindings injected by Vercel.
- **Data Persistence:** Four stateful services share one PostgreSQL `DATABASE_URL` (Aiven `defaultdb` in current `.env`) and fall back to local `/tmp` or `./data/*.json` files when `DATABASE_URL` is unset.

---

## 2. Complete Service Inventory

| Service Name | Directory | Technology | Entry Point | Port (Local Default) | Runtime Model | Deployment Platform | Database | External APIs | Service Dependencies | Core Responsibilities |
|---|---|---|---|---|---|---|---|---|---|---|
| **web** | `apps/web` | Next.js + React + TypeScript | Next.js App Router (`src/app/layout.tsx`) | `3000` (local) | SSR + Client SPA (`next-run.mjs`) | Vercel (`framework: "nextjs"`) | Browser `localStorage` cache (`cadence_user_cache_v1_*`) | Firebase Auth JS SDK | Calls `gateway` (`/api/v1/*`) via `api-client.ts` | UI pages (`/`, `/github`, `/internships`, `/copilot`, `/architecture`), OAuth popups, state hydration |
| **gateway** | `gateway` | Node.js + Fastify + `jose` + `@fastify/cors` | `gateway/src/server.ts` / Vercel `handler` in `gateway/src/app.ts` | `8000` (`GATEWAY_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | None (stateless; in-memory `Map` IP rate limiter) | Firebase JWKS (`googleapis.com/robot/v1/metadata/x509/...`) | Proxies to all 5 backend services via `AUTH_VAULT_URL`, `GITHUB_SERVICE_URL`, `JOBS_MAIL_URL`, `COPILOT_URL`, `SLM_URL` | Auth validation (HS256 JWT + Firebase RS256), CORS, IP rate-limiting, `/api/v1/*` reverse proxy, `/api/v1/cron/tick`, `/api/v1/cron/daily` |
| **auth-vault** | `services/auth-vault` | Node.js + Fastify + `jose` + `pg` + `node:crypto` | `services/auth-vault/src/server.ts` / `handler` in `app.ts` | `8001` (`AUTH_VAULT_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | PostgreSQL (`Pool #1`) or `auth-vault.json` | None | None (leaf identity/secret service) | Register/login/refresh HS256 JWT, `ensureExternalUser`, AES-256-GCM encryption/decryption of GitHub PAT & Gmail OAuth credentials, `/vault/internal/*` |
| **github-maintainer** | `services/github-maintainer` | Node.js + Fastify + `pg` | `services/github-maintainer/src/server.ts` / `handler` in `app.ts` | `8002` (`GITHUB_SERVICE_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | PostgreSQL (`Pool #2`) or `repos.json` | GitHub OAuth (`github.com/login/oauth/*`), GitHub REST API (`api.github.com`) | `auth-vault` (store/decrypt `cred-gh`), `ai-slm-router` (`/analyze-code`) | GitHub OAuth callback, import/manage repos, multi-slot IST schedule check (`getDueSlotForRepo`), `claimAutoSlot`, commit/PR push, `automation_runs` history |
| **jobs-resume-mailer** | `services/jobs-resume-mailer` | Node.js + Fastify + `pg` + `nodemailer` + `pdf-parse` | `services/jobs-resume-mailer/src/server.ts` / `handler` in `app.ts` | `8003` (`JOBS_MAIL_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | PostgreSQL (`Pool #3`) or JSON files + `/tmp/cadence-jobs` | Google OAuth2, Gmail REST API / SMTP, Greenhouse/Lever/Ashby/Workable, Remotive, Arbeitnow, RemoteOK, Serper (optional), public career URLs, DNS MX (`node:dns`), optional AWS S3 | `auth-vault` (store/decrypt/delete `cred-gmail`), `ai-slm-router` (`/parse-resume`, `/generate-email`) | Gmail OAuth2 & auto-refresh, PDF security validation & hybrid parse, Role-Resume mapping, SSRF-guarded crawler, dedup, weighted matching, 6-state MX contact verification, suppression list, MIME PDF email dispatch |
| **apply-copilot-runner** | `services/apply-copilot-runner` | Node.js + Fastify + `pg` | `services/apply-copilot-runner/src/server.ts` / `handler` in `app.ts` | `8004` (`COPILOT_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | PostgreSQL (`Pool #4`) or `copilot.json` | None directly (paired extension interacts with LinkedIn/Unstop DOM) | Reads forwarded `x-user-id` from `gateway` | Generate Chrome extension pairing tokens (`/pair-token`), extension queue/report endpoints (`/extension/*`), application queue CRUD & batch simulation |
| **ai-slm-router** | `services/ai-slm-router` | Node.js + Fastify | `services/ai-slm-router/src/server.ts` / `handler` in `app.ts` | `8005` (`SLM_ROUTER_PORT`) | Serverless Function (Vercel) / Persistent HTTP locally | Vercel (`framework: "fastify"`) | None (stateless compute) | Groq API (`GROQ_API_KEYS` rotation), Google Gemini API (`GEMINI_API_KEYS`), Local Ollama (`OLLAMA_URL`) | Called by `github-maintainer` & `jobs-resume-mailer` | Code analysis/patching (`/analyze-code`) with AST rule fallback, Resume structured JSON extraction (`/parse-resume`), Template email draft (`/generate-email`) |
| **Cadence Apply Copilot Extension** | `apps/extension` | Chrome Extension (Manifest V3 Vanilla JS) | `popup.js` & `content.js` | N/A (Browser) | Browser Extension | Unpackaged / Local Chrome (`UNVERIFIED` store listing) | `chrome.storage.local` | LinkedIn Jobs & Unstop DOM | Calls `gateway` (`/api/v1/copilot/extension/queue` & `/report`) | Reads user-configured Deployment URL + Pairing Token, detects CAPTCHA/human verification frames in DOM and pauses queue item |

---

## 3. Logical Modules Inside `services/jobs-resume-mailer/src/`

Although deployed as **one** Vercel service unit (`jobs-resume-mailer`), its source directory contains 15 specialized modules:

| Module File | Role |
|---|---|
| `app.ts` | Fastify router (OAuth callbacks, `/resumes/*`, `/roles/*`, `/discover`, `/opportunities`, `/contacts/*`, `/suppression`, `/send/*`, `/send-batch`) |
| `pg-store.ts` | PostgreSQL pool + 15-table `ensureSchema()` DDL + CRUD for resumes, roles, mappings, companies, contacts, mail runs |
| `store.ts` | JSON file persistence fallback & domain TypeScript interfaces |
| `storage.ts` | Resume PDF binary persistence abstraction (`"pg"` BYTEA default, `"s3"` SigV4 when env configured, `"local"` fallback) |
| `pdf-parser.ts` | PDF binary security check (blocks `/JavaScript`, `/JS`, `/Launch`, etc.; permits viewer `/OpenAction`), text vs scanned detection, link extraction, regex + SLM parser bridge |
| `mailer.ts` | Vault token fetch, Google OAuth2 refresh (`ensureFreshOAuthAccessToken`), MIME + PDF builder (`nodemailer` stream transport), Gmail REST `messages/send` + optional SMTP |
| `security-net.ts` | SSRF protection (`isPrivateOrReservedIp`, DNS IP verification, redirect re-validation, body size & timeout limits via `safePublicFetch`) |
| `ats-discovery.ts` | ATS public job board connectors (Greenhouse, Lever, Ashby, Workable) + curated `PUBLIC_ATS_SEEDS` |
| `search-discovery.ts` | Permitted feeds (`Remotive`, `Arbeitnow`, `RemoteOK`), official career URL crawling + ATS auto-detection, optional Serper Google search API |
| `crawler.ts` | Orchestrates discovery pipeline (`runAutonomousDiscoveryPipeline`): ATS + feeds + career URLs -> dedup -> matching -> contact extraction |
| `dedup.ts` | Company name/domain normalization, URL canonicalization, SHA256 `job_hash`, trigram similarity threshold (`>= 0.72`) |
| `matching-engine.ts` | Eligibility hard gate + 6-factor weighted scoring (`Skills 35% + Role 25% + Experience 15% + Education 10% + Location 5% + Projects 10%`) |
| `contact-verifier.ts` | Public recruiter email extraction, domain matching, DNS MX lookup (`node:dns`), 6 verification statuses |
| `config.ts` | Port (`8003`), `AUTH_VAULT_URL`, `SLM_ROUTER_URL`, `INTERNAL_MESH_SECRET`, `/tmp` vs `./data` path |
| `server.ts` | Local Node HTTP server entrypoint |

---

## 4. Service Dependency & Trust Boundaries

1. **Public Boundary:** Only `web` (`/(.*)`) and `gateway` (`/api/(.*)`) are exposed publicly through `vercel.json` `"rewrites"`.
2. **Internal Service Trust:** `gateway` validates the user's Bearer token (HS256 JWT or Firebase RS256 ID Token) and forwards requests to downstream services with `x-user-id`, `x-user-email`, `x-user-name`, `x-user-role`, and `x-internal-secret` (`gateway/src/app.ts:215-221`).
3. **Downstream Enforcement:** Each downstream service (`auth-vault`, `github-maintainer`, `jobs-resume-mailer`, `apply-copilot-runner`) verifies `x-internal-secret` before trusting `x-user-id` or serving internal endpoints (`/vault/internal/*`, `/repos/cron-tick`). Notice `ai-slm-router` (`services/ai-slm-router/src/app.ts`) does **not** enforce `x-internal-secret` on its handlers; it relies on not having a public `vercel.json` rewrite (except Gateway's `/api/v1/slm/*` proxy which requires a valid user JWT).
4. **Local Supervisor Topology:** For non-Vercel local runs, `scripts/start-all.mjs` spawns all 7 compiled processes (`node dist/server.js` + `next-run.mjs start`) listening on `localhost:3000` and ports `8000`–`8005`. Similarly, `docker-compose.yml` defines 8 containers (`postgres`, `redis` + 6 Node services, excluding `web`).
