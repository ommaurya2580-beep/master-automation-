# Final Recommendations & Direct Answers (15 Architecture Questions)

---

## Epistemic Classification Summary

- **Existing Verified Facts:** 7 Vercel units in 1 project (`cadence-automation`), single Aiven DB (`pg-cd3fa04-ommaurya2580-d113.f.aivencloud.com:28760/defaultdb`), 4 unpooled `pg.Pool`s, runtime `ensureSchema()`, `SELECT *` in `listAllEnabledRepos()`, `BYTEA` PDF storage in DB (`storage.ts`), `hydrateFromGateway()` firing 15 concurrent calls, all 5 Next.js pages being `"use client"`, zero active Redis/BullMQ dependencies.
- **Proposed Architecture:** Moving frontend/assets to Cloudflare Pages + R2, Gateway/Vault/Workers to AWS EC2, async jobs to Redis + BullMQ, 3 domain DBs across Neon + Aiven, and evaluating 4 lightweight Render services + UptimeRobot.
- **Provider Limitations (Verified):** Vercel Hobby 4h Active CPU/mo; AWS Free Tier 750 total EC2 hours/mo pooled across an account (or 6-mo credits post-July 15, 2025); Render Free 512 MB RAM / ~0.1 vCPU / 750h/workspace / 15-min idle sleep (~30–50s wake) / multi-account TOS risk / 25 MB non-persistent Redis; Neon 1 GB & **100 CU-hours/mo**; Upstash 500k commands/mo; Aiven 1 GB RAM / 20 max connections; UptimeRobot Free 5-min checks.
- **Unverified Account Information:** Your exact AWS account creation date, AWS remaining credits / `ap-south-1` `t3.micro` eligibility, actual Aiven dashboard historical RAM spike logs, live `cron-job.org` 9044261 status, and whether a custom domain exists on Cloudflare yet.

---

## Direct Answers to Your 15 Questions

### 1. Can four Render Free services handle the proposed lightweight APIs?
- **Partially yes for pure HTTP CRUD**, provided PDF parsing, repo scanning, crawling, and email batching are 100% offloaded to EC2-02 workers and PDF uploads use **Cloudflare R2 Presigned URLs** (so 5 MB base64 payloads never enter Render's 512 MB RAM).
- **However, `~0.1 vCPU` + 50s wake-up delays make them fragile under >25–50 truly concurrent requests**, and Render 04 (`ai-slm-router`) is an unnecessary external network hop when EC2-02 calls Groq/Gemini directly.

### 2. Can UptimeRobot keep services active under Render's current policies?
- **Mechanically, a 5-minute check resets Render's 15-minute idle timer** unless Render recycles the container or probe fails transiently.
- **Practically & Policy-wise: DO NOT depend on it.** Keeping a free service running 24x7 uses 720–744 of Render's 750h monthly cap (leaving just 6 hours on 31-day months), cannot prevent random platform restarts (30–50s gaps), and using multi-account pingers to mimic paid 24x7 hosting violates Render's fair-use intent.

### 3. Will four independent workspaces have sufficient instance-hours?
- **Only barely on paper (744h vs 750h on 31-day months = 6h buffer) — and with serious risk:** any deploy overlap or secondary test service inside a workspace exhausts the 750h cap before month-end, plus maintaining 4–5 free accounts on Render carries **linked account suspension risk**.

### 4. How much RAM will each API approximately need?
- With heavy work moved to EC2-02 and R2 presigned URLs:
  - `github-maintainer` API: **~70–110 MB** (fits 512 MB)
  - `jobs-resume-mailer` API: **~85–130 MB** metadata/presign only; **spikes >150–300 MB (OOM risk)** if kept parsing 5 MB base64 PDFs inline!
  - `apply-copilot-runner` API: **~60–90 MB** (fits 512 MB)
  - `ai-slm-router` API: **~50–80 MB** if prompts are size-capped (`<= 64 KB`) and streaming avoids large buffers.
  - `EC2-01` (`Nginx` + `Gateway` + `Auth Vault`): **~340–410 MB total**.
  - `EC2-02` (`Redis 7` + `Scheduler` + Consolidated BullMQ Worker): **~450–650 MB total** (fits 1 GB RAM + 2 GB swap).

### 5. Which APIs should run on Render and which should remain on AWS?
- **Must stay on AWS (`EC2-01` / `EC2-02`):** `Nginx`, `Fastify API Gateway`, `Auth Vault`, `Redis`, `Central Scheduler`, all **5 Workers**, and `AI Router` (avoiding external Render hops during worker execution).
- **Safe on Render (if keeping multi-provider):** `Render 05 (Staging)` first; optionally stateless/CRUD-only HTTP layers (`github-api`, `jobs-api`, `copilot-api`) ONLY if you accept occasional cold restarts and move R2 uploads to presigned URLs. **Even better for $0 stability:** Co-locate the lightweight Fastify APIs inside `EC2-01` behind `Nginx` alongside Gateway + Auth Vault so there are zero external network hops or Render sleep risks!

### 6. Can the background workers run on two EC2 instances?
- **Yes cleanly (`EC2-02` primarily, `EC2-03` optional overflow later)** — **BUT watch the AWS 750h limit:** `EC2-01` + `EC2-02` in **ONE AWS account** runs ~1,488 hours/month, exceeding the 750-hour free tier halfway through the month! Either run API + Consolidated Workers cleanly on **1 EC2** to stay strictly **$0/month** inside 1 AWS account, or expect standard EC2 hourly billing once credits/hours run out.

### 7. Should Redis be self-hosted or managed?
- **Self-hosted Redis 7 (`--appendonly yes --maxmemory-policy noeviction`) on `EC2-02` is strongly recommended.** Upstash Redis Free's **500,000 commands/month** limit will be exhausted rapidly by 6 constantly polling BullMQ queues, and Render Free Key Value (25 MB) wipes queued jobs on restart.

### 8. Is three-database separation justified?
- **Technically optional at 10–100 users** (1 Postgres DB with PgBouncer & no `BYTEA` easily handles it), **but cleanly compatible and safe** when structured as **2 projects inside ONE Neon account** (`DB-01 Identity/Copilot` + `DB-02 GitHub`, leveraging Neon's 100-project allowance & 10,000 PgBouncer connections) + **existing Aiven (`DB-03 Jobs & Mail`)**. Crucially, cache GitHub schedule triggers in **EC2-02 Redis** and query Neon `DB-02` only periodically (`>=10–15 min` or on changes) so Neon stays within **100 CU-hours/month**!

### 9. How should Firebase Authentication integrate with Fastify?
- Browser obtains **Firebase ID Token** (`apps/web/src/lib/firebase.ts`). Every request sends `Authorization: Bearer <token>` to **`EC2-01` Fastify Gateway**.
- Gateway verifies signature/claims via cached Google JWKS (`jose` already implemented) — plus optional `firebase-admin` `verifyIdToken(token, true)` on sensitive vault/admin actions — extracts canonical `uid = payload.sub`, and injects `x-user-id` + `x-internal-secret` downstream. Remove fallback demo UIDs in production and stop mixing internal HS256 JWTs with Firebase tokens.

### 10. Can this architecture support 100+ registered users?
- **Yes for 100+ registered users asynchronously:** Queueing crawls, PDF parses, GitHub patches, AI drafts, and rate-limited Gmail dispatches via EC2-02 BullMQ spreads morning IST peaks cleanly instead of timing out HTTP requests. Synchronous HTTP capacity on Render `0.1 vCPU` free tiers, however, will bottleneck under high **simultaneous** traffic.

### 11. What concurrent-user capacity should be tested?
- Test **10 -> 25 -> 50 -> 100 concurrent virtual users** (`k6` / `autocannon`) against Staging before production cutover, measuring Render 512 MB RAM ceilings, Aiven active connections (`<= 12`), Gateway circuit breaker behavior, and `EC2-02` swap/CPU usage.

### 12. What happens if one Render service sleeps?
- First request hits a **~30–50 second cold start**. Gateway timeouts (<15s) or OAuth callbacks can fail with `504`/`502`, triggering the Gateway circuit breaker until the instance finishes booting. Background workers on `EC2-02`, however, **keep running uninterrupted** because they read Neon/Aiven/R2 directly!

### 13. What happens if `EC2-02` goes down?
- **API reads/logins via `EC2-01` + UI on Cloudflare stay online**, while background job queues pause. When `EC2-02` restarts, **Redis AOF restores queued jobs**, BullMQ reclaims stalled jobs after `lockDuration`, and `Central Scheduler` picks up missed slots cleanly without duplicates (except ambiguous in-flight email timeouts marked `delivery_unknown` for safety).

### 14. What is the minimum-cost deployment strategy?
- **Strict $0/Month Realistic Strategy (Zero TOS Risk, High Uptime):**
  1. **Cloudflare Pages** (`output: "export"`) + **Cloudflare DNS/SSL** + **Cloudflare R2** (10 GB Free) -> `$0`
  2. **Firebase Auth Spark** -> `$0`
  3. **1 Single AWS EC2 (`t3.micro` + 2 GB Swap)** running `Nginx + Gateway + Auth Vault + Lightweight APIs (or Render staging) + Local Redis AOF + Consolidated BullMQ Workers` (fits 750h/mo free limit cleanly in 1 AWS account!) -> `$0` *(until 6–12 mo AWS free period expires; then ~$5/mo single VPS)*
  4. **1 Neon Account (DB-01 + DB-02)** + **Existing Aiven Account (DB-03)** + **Daily R2 `pg_dump` backups** -> `$0`
  5. **1 Render Workspace (`Render 05 Staging` + tests)** + **UptimeRobot Free** + **Sentry Free** -> `$0`
- *(Compare: Using `EC2-01` + `EC2-02` inside 1 AWS account exceeds 750h/mo after Day 15 unless hosted across 2 separate eligible accounts or upgraded to paid EC2.)*

### 15. Which components should be deployed first?
Follow **Migration Phases 1–5**:
1. Backup Aiven DB + check AWS account eligibility/credits (`Phase 1–2`)
2. Provision Neon DB-01 & DB-02 + Cloudflare R2 bucket & migrate schema cleanly (`Phase 4 & 9`)
3. Deploy **AWS `EC2-01` (Nginx + Gateway + Auth Vault)** behind Cloudflare HTTPS (`Phase 5`)
4. Provision **AWS `EC2-02` (Redis + Central Scheduler + BullMQ Workers)** and validate in **Render 05 Staging** (`Phase 6–8`)
5. Deploy **Cloudflare Pages** frontend + run 100-user load tests -> cut over production & archive Vercel backend dependencies (`Phase 10–14`).
