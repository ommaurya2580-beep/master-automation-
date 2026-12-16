# Four Render Free Services Evaluation Plan

## 1. Official Render Free Tier Limits (Verified)

| Resource / Policy | Official Render Free Limit | Planning Impact |
|---|---|---|
| **RAM per Free Web Service** | **512 MB** | Strict ceiling; Exceeding causes instant OOM restart (`Out of memory`). Node services must use `--max-old-space-size=350` and avoid heavy buffers (no 5 MB PDF buffering or Chrome headless!). |
| **CPU per Free Web Service** | **~0.1 vCPU** (shared fractional CPU) | Unsuitable for CPU-heavy PDF parsing, multi-file AST diffing, or large concurrent bcrypt/scrypt password hashing. HTTP CRUD + JSON routing only! |
| **Instance Hours per Workspace** | **750 hours/month per workspace** | 30-day month = **720 hours**; 31-day month = **744 hours**. Leaves only **6 hours** of overlap/build/deploy margin on a 31-day month if kept awake 24/7! |
| **Idle Spin-Down (Sleep)** | Spins down after **15 minutes** of no inbound HTTP/WS traffic | Next request suffers a **~30–60 second cold start** while instance boots. Spun-down time does not burn the 750h quota. |
| **Background Workers & Disk** | **No free Background Workers** ($7/mo Starter); **Ephemeral disk only** | Cannot rely on local filesystem storage across restarts or background daemons on Render Free. |
| **Outbound Bandwidth** | **100 GB/month** per workspace | Standard JSON API traffic is low (~few GB/mo), so bandwidth is safe unless proxying large PDFs directly through Render (avoid by using Cloudflare R2 signed URLs!). |
| **Multi-Account Policy Risk** | Fair-use / anti-abuse TOS restricts creating multiple accounts to bypass free limits | Linking 4–5 accounts for one commercial/multi-user product carries account suspension risk across workspaces. |

---

## 2. Service-by-Service Feasibility Audit (Render 01–05)

### Render 01 — `github-maintainer` API (HTTP Only)
- **Allowed Work:** Repo list (`GET /repos`), add/update/delete repo configs (`POST/PATCH/DELETE /repos`), bulk updates, OAuth connect/callback, `POST /repos/scan` -> **ONLY validates request & pushes job to EC2-02 BullMQ** (`github-maintenance`), returns `202 Accepted` + `jobId`, and `GET /repos/runs` status.
- **Forbidden on Render 01:** Fetching entire GitHub repo trees, running AST diffs (`buildLineDiff`), or calling AI code analysis inside the HTTP handler.
- **Estimated Memory:** ~70–110 MB (lightweight Fastify + `pg.Pool max: 2`). **Fits 512 MB.**
- **Cold-Start Impact:** Moderate (`OAuth callback` from GitHub waits up to 30s — if Render 01 is asleep for 50s on callback, GitHub OAuth UX fails or times out!).

### Render 02 — `jobs-resume-mailer` API (HTTP Only)
- **Allowed Work:** Target Role CRUD (`/roles`), Opportunity/Contact/Suppression metadata reads, Mail settings CRUD, issuing **Cloudflare R2 Presigned Upload/Download URLs** (so 5 MB PDF uploads go directly `Browser -> R2`, NEVER buffering 5 MB base64 inside Render's 512 MB RAM!), and enqueuing `job-discovery`, `resume-processing`, or `email-outreach` jobs into BullMQ.
- **Forbidden on Render 02:** Parsing base64 PDFs (`pdf-parse` / Flate decompression), crawling ATS/career websites, running DNS MX checks, or building MIME PDF emails (`nodemailer` attachment buffers).
- **Critical Memory Trap (Existing Code Gap):** Right now, `/resumes/upload` in `jobs-resume-mailer/src/app.ts:608-639` accepts a full **5 MB base64 JSON payload** (~6.7 MB string -> decoded 5 MB `Buffer` + regex/decompression = 30–80 MB spike per concurrent upload). **On Render 02 (512 MB RAM / 0.1 CPU), this MUST be refactored to R2 Presigned URLs + EC2-02 Resume Worker**, otherwise 5–10 concurrent uploads will OOM-crash Render 02!

### Render 03 — `apply-copilot-runner` API
- **Allowed Work:** `POST /pair-token`, `GET /extension/queue`, `POST /extension/report`, `GET/POST /applications`, and enqueuing heavy tasks to `copilot-tasks`.
- **Estimated Memory:** ~60–90 MB (`pg.Pool max: 2`). **Fits 512 MB easily.**
- **Note on Redundancy:** Do NOT duplicate `apply-copilot-runner` on both EC2-01 and Render 03.

### Render 04 — `ai-slm-router` API
- **Allowed Work:** Thin HTTPS proxy to Groq API (`GROQ_API_KEYS` rotation) and Gemini API with prompt schema/fact validation.
- **Estimated Memory:** ~50–80 MB normally; **WARNING on Streaming/Large Prompts:** Buffer size limits must cap input payload (`<= 64 KB` prompt text) and avoid buffering giant multi-megabyte responses.
- **Critical Latency / Architecture Reality:** If EC2-02 AI Worker calls Render 04 over public internet just to reach Groq/Gemini, it adds: `EC2-02 -> Public Internet -> Render 04 (might be cold-sleeping!) -> Groq -> Render 04 -> EC2-02`. For EC2-02 workers, calling Groq/Gemini directly (or running `ai-slm-router` locally inside EC2-01/EC2-02) eliminates Render 04 as an external sleep point!

### Render 05 — Staging & Integration Testing
- **Role:** Runs full integration tests (`scripts/test-phase*.mjs`) against a **Neon Staging Branch** before deploying to EC2/Production. Ideal use case for Render Free because 15-min idle sleep does zero harm in staging!

---

## 3. Instance-Hour & Sleep Risk Table Across Render 01–04

| Workspace | 30-Day Active Hours | 31-Day Active Hours | 750h Quota Margin (31d) | Connections Needed | Sleep / Restart Risk |
|---|---|---|---|---|---|
| Render 01 (`github-api`) | 720h (if kept awake) | 744h | **Only 6h buffer** | 2 PG (`Neon-02`) + 2 Redis (`EC2-02`) | Any zero-downtime overlap deploy or multi-region test can cross 750h! Render restarts container unpredictably. |
| Render 02 (`jobs-api`) | 720h (if kept awake) | 744h | **Only 6h buffer** | 2–3 PG (`Aiven-03`) + 2 Redis (`EC2-02`) | High latency risk on Google Gmail OAuth2 callbacks if asleep when user clicks Authorize. |
| Render 03 (`copilot-api`) | 720h (if kept awake) | 744h | **Only 6h buffer** | 2 PG (`Neon-01`) + 1 Redis (optional) | Chrome Extension popup sync fails/times out on 50s wake-up. |
| Render 04 (`ai-router`) | 720h (if kept awake) | 744h | **Only 6h buffer** | 0 PG / 0 Redis | Completely unnecessary network hop if AI Worker runs on EC2-02. |

> **Honest Verdict:** Because 4 services × 744h relies on 4 separate accounts staying under a 6-hour margin on 31-day months **and** introduces ToS + 50s cold-restart risks on OAuth callbacks, **consolidating those 4 ultra-light APIs into EC2-01 Docker (or deploying only non-time-critical staging/stateless routes to 1 legitimate Render workspace)** is significantly more reliable than spreading them across 4 Render accounts.
