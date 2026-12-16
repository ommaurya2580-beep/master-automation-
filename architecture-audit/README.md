# Cadence Platform — Complete As-Is Architecture Audit

> **Audit Scope & Date:** Read-only technical audit of the existing repository at commit `0fc5167` (2026-12-15). Zero source files, workflows, schemas, or deployment settings were modified.

---

## 1. Executive Summary

**Cadence** (`cadence-automation-platform`) is a multi-user SaaS automation workspace written in TypeScript/Node.js. It combines four functional areas behind one Next.js frontend (`apps/web`) and one Fastify API Gateway (`gateway`):

1. **Auth & Encrypted Credential Vault (`services/auth-vault`)** — Manages user registration/login (optional HS256 JWT mode alongside Firebase Auth), and encrypts/decrypts user GitHub PATs, Gmail OAuth2 tokens, and SMTP credentials using AES-256-GCM.
2. **GitHub Maintenance Automation (`services/github-maintainer`)** — Imports user GitHub repositories, tracks per-repository IST schedules (`schedule_times`), fetches repository candidate files, requests AI/AST patches from `ai-slm-router`, and pushes commits or opens pull requests on GitHub.
3. **Internships, Resume Vault & Mail Outreach (`services/jobs-resume-mailer`)** — Implements Phases P1–P3 of the Email Automation roadmap: Google Gmail OAuth2 + Gmail REST API delivery (`mailer.ts`), hybrid PDF resume parsing & user verification (`pdf-parser.ts`), strict Role-to-Resume mapping, SSRF-guarded ATS/job-feed discovery (`ats-discovery.ts`, `crawler.ts`, `search-discovery.ts`, `security-net.ts`), SHA256/trigram deduplication (`dedup.ts`), weighted matching (`matching-engine.ts`), and 6-state DNS MX contact verification (`contact-verifier.ts`).
4. **AI SLM Router & Apply Copilot (`services/ai-slm-router`, `services/apply-copilot-runner`, `apps/extension`)** — Provides stateless LLM routing (Groq multi-key rotation → Gemini → local Ollama → AST fallback) and browser extension pairing for LinkedIn/Unstop assisted application queues.

### Critical Architectural Reality (Confirmed by Code & Vercel Metadata)

- **1 Single Vercel Project Deploying 7 Service Units:** Although `vercel.json` defines 7 services under `"services"`, all 7 deploy together inside **one Vercel project** (`cadence-automation`, `prj_k5GNsU9AU35HHJneETIhoypN9jAm`), using Vercel Services serverless Node.js 26.x functions for the backend (`gateway` + 5 services) and Next.js for `web`.
- **1 Single PostgreSQL Database Instance Hit by 4 Separate Pools:** Local `.env` points to a single Aiven PostgreSQL endpoint (`pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760/defaultdb`), and `auth-vault`, `github-maintainer`, `jobs-resume-mailer`, and `apply-copilot-runner` each instantiate their own `pg.Pool` (`max: 1` per serverless lambda instance on Vercel) with cold-start `ensureSchema()` DDL execution.
- **No Active Redis or BullMQ Runtime:** While `docker-compose.yml` defines a `redis:7-alpine` container for local Compose, **no `package.json` includes `redis`, `ioredis`, or `bullmq`**, and no backend code connects to Redis. Scheduled automation runs synchronously via external HTTP cron hits to `/api/v1/cron/tick` and `/api/v1/cron/daily`.
- **PDFs Stored in PostgreSQL `BYTEA`:** `services/jobs-resume-mailer/src/storage.ts` supports S3 SigV4, PostgreSQL `BYTEA`, or local `/tmp` fallback, but because `STORAGE_DRIVER=s3` is not configured in `.env.example` or `.env`, all uploaded resume binaries are stored in PostgreSQL (`resumes.pdf_bytes` and `role_profiles.pdf_bytes`).

---

## 2. Project Overview & Repository Layout

```text
master in automation/
├── apps/
│   ├── web/                  # Next.js 15/React frontend (5 App Router pages)
│   └── extension/            # Chrome MV3 Extension (Apply Copilot for LinkedIn/Unstop)
├── gateway/                  # Fastify API Gateway (:8000) — auth guard, rate limit, HTTP proxy, cron orchestrator
├── services/
│   ├── auth-vault/           # Identity + AES-256-GCM encrypted token storage (:8001)
│   ├── github-maintainer/    # GitHub OAuth, repo sync, scheduled auto-commit/PR engine (:8002)
│   ├── jobs-resume-mailer/   # Gmail OAuth2, PDF vault, ATS/feed crawler, matcher, MX verifier (:8003)
│   ├── apply-copilot-runner/ # Extension pairing tokens & form-fill queue (:8004)
│   └── ai-slm-router/        # Stateless Groq/Gemini/Ollama/AST code & resume AI router (:8005)
├── db/
│   └── schema.sql            # Unified reference PostgreSQL DDL (384 lines)
├── scripts/
│   ├── db-init.mjs           # Manual schema initializer CLI
│   ├── start-all.mjs         # Local supervisor launching all 7 Node processes
│   └── test-phase*.mjs       # Integration tests (phases 2–6)
├── .github/workflows/
│   ├── cadence-scheduler.yml # Every-5-minute cron -> /api/v1/cron/tick
│   └── daily-automation.yml  # Daily 03:30 UTC cron -> /api/v1/cron/daily
├── docker-compose.yml        # Local 8-container topology (postgres, redis + 6 Node services)
├── vercel.json               # Vercel Services multi-root config & /api/* -> gateway rewrite
└── package.json              # Root workspace scripts (build:services, start, test, db:init)
```

---

## 3. Technology Stack

| Layer | Technology | Evidence |
|---|---|---|
| **Frontend Framework** | Next.js + React + TypeScript + Tailwind CSS | `apps/web/package.json` (`next`, `react`, `react-dom`, `lucide-react`) |
| **Frontend Auth** | Firebase Authentication (`firebase` JS SDK) + Gateway HS256 JWT fallback | `apps/web/src/lib/firebase.ts`, `apps/web/src/components/providers/app-provider.tsx` |
| **API Gateway** | Node.js + Fastify + `@fastify/cors` + `jose` (JWKS & HS256 JWT) | `gateway/package.json`, `gateway/src/app.ts` |
| **Microservices Runtime** | Node.js (Vercel runtime `26.x`) + Fastify (`5` separate services) | `services/*/package.json`, Vercel project metadata (`nodeVersion: "26.x"`) |
| **Database** | PostgreSQL via `pg` driver (`node-postgres`), hosted on Aiven (`defaultdb`) | `services/*/src/pg-store.ts`, `db/schema.sql`, `.env` (`DATABASE_URL` host) |
| **Local Fallback Storage** | JSON file stores (`services/*/src/store.ts`) when `DATABASE_URL` is absent | `services/*/src/pg-store.ts` (checks `!databaseUrl`) |
| **PDF Parsing & Mail** | `pdf-parse` + native Flate/regex fallback + `nodemailer` (Gmail API MIME & SMTP) | `services/jobs-resume-mailer/package.json`, `pdf-parser.ts`, `mailer.ts` |
| **AI / LLM Providers** | Groq API (multi-key rotation `GROQ_API_KEYS`), Google Gemini API, optional Ollama | `services/ai-slm-router/src/config.ts`, `analyzer.ts`, `resume-parser.ts` |
| **Browser Extension** | Chrome Manifest V3 (`storage`, `activeTab`, `scripting`) | `apps/extension/manifest.json`, `popup.js`, `content.js` |
| **Deployment & CI/CD** | Vercel Services (`framework: "services"`), GitHub Actions, `Dockerfile` per service | `vercel.json`, `.github/workflows/*.yml`, `services/*/Dockerfile` |

---

## 4. Audit Documentation Index

1. [CURRENT_ARCHITECTURE.md](./CURRENT_ARCHITECTURE.md) — Service inventory, responsibilities, ports, dependencies
2. [DEPLOYMENT_MAP.md](./DEPLOYMENT_MAP.md) — Exact hosting boundaries, Vercel metadata, runtime classification
3. [DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md) — PostgreSQL pools, tables, columns, `ensureSchema()`, indexes, `BYTEA`/`JSONB`
4. [API_AND_DATA_FLOW.md](./API_AND_DATA_FLOW.md) — End-to-end trace of all 16 application flows
5. [CRON_AND_WORKERS.md](./CRON_AND_WORKERS.md) — GitHub Actions crons, external trigger references, scheduler & worker gaps
6. [EXTERNAL_INTEGRATIONS.md](./EXTERNAL_INTEGRATIONS.md) — External APIs, auth flows, sync vs async classification
7. [PERFORMANCE_AUDIT.md](./PERFORMANCE_AUDIT.md) — Vercel Active CPU, Aiven PG memory/connections, cold starts, query bottlenecks
8. [ARCHITECTURE_DIAGRAMS.md](./ARCHITECTURE_DIAGRAMS.md) — All 8 Mermaid architectural diagrams
9. [ARCHITECTURE_ISSUES.md](./ARCHITECTURE_ISSUES.md) — Confirmed bugs, potential scaling bottlenecks, unverified items
