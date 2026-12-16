# Security, Multi-User Isolation & Failure Recovery Design

---

## 1. Security & Multi-User Tenant Isolation

1. **Zero Public Exposure of Internal Microservices:**
   - Render services (`Render 01–04`) and internal EC2 ports (`8001–8005`, Redis `6379`) must **never** accept unauthenticated public requests.
   - `EC2-01 Nginx` accepts HTTPS traffic **only from Cloudflare Proxy IP ranges** on port `443`.
   - Every downstream microservice validates **HMAC/constant-time `x-internal-secret`** (fixing `ai-slm-router`'s missing middleware check) plus **`x-user-id`** extracted cryptographically by Gateway from Firebase ID Token.
   - **Remove Silent Demo UID Fallbacks in Production:** Remove `|| "usr_01_om_maurya"` default fallbacks (`apply-copilot-runner`, `github-maintainer`, `jobs-resume-mailer`) whenever `NODE_ENV === "production"` — fail closed with `401 Unauthorized`!
2. **Per-User Data Isolation & Workspace Authorization:**
   - Every table query includes strict `WHERE user_id = $1` (plus `workspace_id` check via `workspace_members`).
   - Browser uploads/downloads to Cloudflare R2 use **user-scoped object prefixes (`resumes/{userId}/{resumeId}/...`)** and 60s server-signed presigned URLs issued **only after verifying ownership in DB-03**.
   - **Fix Legacy Bugs Before Cutover:** Change wildcard `postMessage(..., '*')` in `services/github-maintainer/src/app.ts:330` to `window.location.origin` and fix hardcoded `"app-201"` in `apps/extension/content.js:39`.
3. **Encrypted Vault Tokens & Secrets Management:**
   - `auth-vault` encrypts GitHub & Gmail tokens using AES-256-GCM (`VAULT_MASTER_KEY`). Never store plain secrets in `DB-02`, `DB-03`, Redis job payloads, or logs! (BullMQ job data carries `userId`, `oppId`, `roleId`, `resumeId` — workers call `auth-vault /vault/internal/decrypt` over internal network only at execution time.)
   - **Hash Pairing Tokens:** Store SHA-256 hash of `copilot_pairing_tokens` in Neon DB-01 rather than raw plaintext tokens.
4. **Redis & Network Security on EC2-02:**
   - Bind Redis with strong `requirepass` (`>= 32` chars), `rename-command FLUSHALL ""`, `rename-command FLUSHDB ""`, `rename-command CONFIG ""`, and restrict port `6379` in AWS Security Group strictly to **`EC2-01`'s IP** over TLS/WireGuard tunnel.
5. **Rate Limiting & Abuse Protection:**
   - Distributed **Redis sliding-window rate limiter** inside `EC2-01` Gateway (replacing broken per-lambda in-memory `Map`) + per-user BullMQ enqueue quotas (max daily crawls, max daily emails, max repo scans/hr).
   - Enable **Firebase App Check** (reCAPTCHA Enterprise 10k free/mo) on login/signup & sensitive API mutations.
6. **Immutable Audit Trail:**
   - Record credential changes, resume uploads/verifications, approval transitions (`MANUAL`/`AUTO`/`PAUSE`), suppression additions, and failed/DLQ deliveries in `audit_logs`.

---

## 2. Comprehensive Failure Modes & Recovery Architecture

| Failure Scenario | Single Point of Failure? | Impact Without Mitigation | Automated Recovery & Safeguards |
|---|---|---|---|
| **Render Free service sleeps (`15m` idle) or restarts (`512 MB` OOM)** | Yes if service sits only on Render | 30–50s delay or `502/503` on OAuth callbacks & API clicks | Gateway sets `25s` timeout on OAuth/GET wakeups, bounded `1x` GET retry, **30s circuit breaker** (opens after 5 errors), UptimeRobot alerts; critical zero-sleep fallback can point to EC2-01 if needed |
| **AWS `EC2-01` (Gateway/Nginx) goes down** | **YES — Single Entry Point** | Frontend gets `502`/`504`, Chrome Extension offline; **EC2-02 scheduled workers continue running!** | Keep Cloudflare CDN serving UI gracefully; AWS CloudWatch / UptimeRobot alerts owner immediately; `systemd`/Docker `restart: unless-stopped` + automatic user-data recovery; optional Render 05 emergency DNS failover |
| **AWS `EC2-02` (Redis/Workers) goes down** | **YES — Async Engine** | User UI reads & CRUD still work; background jobs pause until reboot | Redis AOF (`appendonly yes` on EBS) restores queued BullMQ jobs on reboot; BullMQ reclaims stalled jobs after `lockDuration`; Central Scheduler's idempotent `slotKey` catches up safely without duplicate runs |
| **Redis unavailable** | Yes for async enqueue | Manual `/discover`, `/repos/scan`, `/send` queue calls cannot enqueue | Gateway returns `503 Queue Temporarily Unavailable` (never silently drops request!); Rate limiter fails *open* gracefully with warning log rather than blocking logins |
| **Database (`Neon DB-01/02` or `Aiven DB-03`) unavailable** | Yes per domain | Isolated impact! E.g. if `DB-02` fails, Identity (`DB-01`) & Mail (`DB-03`) keep functioning! | Graceful degradation per service; BullMQ jobs failing on DB errors stay in queue with exponential backoff; daily R2 `pg_dump` backups |
| **Firebase unavailable / JWKS fetch timeout** | Yes for new logins | Existing ID tokens still verify locally via **cached JWKS public keys** on EC2-01 for up to token TTL (1h)! | Cache Google x509 JWKS certs in memory + fallback stale-while-revalidate when external JWKS CDN temporarily fails |
| **GitHub API rate limit (`403` / `429`)** | External | Repo commit/PR fails | Respect `X-RateLimit-Reset` header; BullMQ `github-maintenance` schedules delayed retry (`moveToDelayed`) and inserts `skipped` run log |
| **Gmail API `401` / `429` / `invalid_grant` / Timeout** | External | Email dispatch fails | `401`: refresh OAuth token once via `auth-vault`. `invalid_grant`: mark `gmail_accounts.status = 'revoked'`, pause user's mail automation, audit alert. **Ambiguous network timeout (`ETIMEDOUT`):** Mark status `delivery_unknown` and **DO NOT blindly auto-retry** (prevents duplicate emails to recruiters!) |
| **Groq / Gemini rate limit or outage** | Multi-provider fallback | AI draft/parse slower | `ai-slm-router` rotates across all `GROQ_API_KEYS` -> `GEMINI_API_KEY` -> deterministic AST/regex fallback; BullMQ retries failed AI jobs with jittered backoff |
